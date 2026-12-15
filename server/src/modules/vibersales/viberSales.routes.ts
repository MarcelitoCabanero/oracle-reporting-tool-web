import { Router, type Response } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  allowedStoresSql,
  enforceStoreScope,
  isAllToken,
  isStoreAllowed,
  listScopedStoresHandler,
} from '../auth/storeScope.js';
import type { AuthUser } from '../auth/token.service.js';

export const viberSalesRouter = Router();

viberSalesRouter.use(requireAuth);
viberSalesRouter.use(enforceStoreScope);

export type ViberSalesStatus = 'Pending' | 'Verified';
export type ViberSalesStatusFilter = 'ALL' | ViberSalesStatus;

export interface Last4HoursEntry {
  hourLabel: string;
  ringQty: number;
  shellQty: number;
}

export interface ViberSalesListItem {
  eodId: number;
  locationName: string;
  businessDate: string;
  status: ViberSalesStatus;
  netSales: number;
  targetNetSales: number;
  netSalesAchievePct: number;
  cumNetSales: number;
  monthlyTargetNetSales: number;
  cumAchievePct: number;
  customerCount: number;
  apc: number;
  manHours: number;
  costOfStaff: number;
  csPct: number;
  allocWastePct: number;
  managerName: string;
  remarks: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  updatedAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export interface ViberSalesDetail extends ViberSalesListItem {
  lastTransactionTime: string | null;
  syncId: string | null;
  headqSyncedAt: string | null;
  headqSyncError: string | null;
  // Discounts
  scDiscQty: number;
  scDiscAmt: number;
  pwdDiscQty: number;
  pwdDiscAmt: number;
  empDiscQty: number;
  empDiscAmt: number;
  // MSR Categories
  donutSoldQty: number;
  donutSoldAmt: number;
  beverageQty: number;
  beverageAmt: number;
  jpopsQty: number;
  jpopsAmt: number;
  jclubQty: number;
  jclubAmt: number;
  pastryQty: number;
  pastryAmt: number;
  jcoolQty: number;
  jcoolAmt: number;
  // Menu Highlights
  familyTreatsQty: number;
  hotFoodQty: number;
  premiumDonutsQty: number;
  sigDrinks20gQty: number;
  sigDrinks10gQty: number;
  merchandiseQty: number;
  merchandiseAmt: number;
  ecoBagQty: number;
  ecoBagAmt: number;
  // Donut Waste & Buffer Summary
  wastePlainWp: number;
  wasteToppingWt: number;
  wasteDoughPcs: number;
  wasteDoughGrams: number;
  rawWaste: number;
  wasteFrozenDough: number;
  wasteEstimateWe: number;
  wastePlainWpl: number;
  wasteSalesWs: number;
  wasteJpopsBoxes: number;
  staffMealPcs: number;
  // Percentage Allocation
  allocSoldQty: number;
  allocSoldPct: number;
  allocFocQty: number;
  allocFocPct: number;
  allocWasteQty: number;
  allocWastePct: number;
  allocBufferQty: number;
  allocBufferPct: number;
  allocVarianceQty: number;
  allocVariancePct: number;
  allocTransferQty: number;
  allocTransferPct: number;
  allocProducedQty: number;
  // Last 4 Hours
  last4Hours: Last4HoursEntry[];
}

export interface ValidatedListQuery {
  dateFrom: string;
  dateTo: string;
  locationName: string;
  status: ViberSalesStatusFilter;
  search: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TABLE_MISSING_MSG =
  'Viber Sales EOD table (dbo.dts_viber_sales_eod) has not been synced by Desktop yet.';

export function canVerifyOrReopenEod(user: AuthUser | undefined): boolean {
  const role = (user?.access ?? '').trim().toLowerCase();
  return role === 'admin' || role === 'area manager';
}

export function resolveVerifierDisplayName(user: AuthUser | undefined): string {
  const loc = (user?.locationName ?? '').trim();
  const uname = (user?.username ?? '').trim();
  return (loc || uname || 'HQ Verifier').slice(0, 120);
}

export function parseEodIdParam(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

export function parseLast4HoursJson(raw: unknown): Last4HoursEntry[] {
  if (!raw) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const entries: Last4HoursEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const hourLabel = String(obj.hourLabel ?? '').trim();
    if (!hourLabel) continue;
    const ringQty = Number(obj.ringQty);
    const shellQty = Number(obj.shellQty);
    entries.push({
      hourLabel,
      ringQty: Number.isFinite(ringQty) ? ringQty : 0,
      shellQty: Number.isFinite(shellQty) ? shellQty : 0,
    });
  }
  return entries;
}

function getPhTodayIso(): string {
  const phMs = Date.now() + 8 * 60 * 60 * 1000;
  return new Date(phMs).toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function validateListQuery(
  query: Record<string, unknown>
): { ok: true; data: ValidatedListQuery } | { ok: false; error: string } {
  const today = getPhTodayIso();
  const rawDateTo = typeof query.dateTo === 'string' && query.dateTo.trim() ? query.dateTo.trim() : today;
  const rawDateFrom =
    typeof query.dateFrom === 'string' && query.dateFrom.trim()
      ? query.dateFrom.trim()
      : addDaysIso(rawDateTo, -6);

  if (!ISO_DATE_RE.test(rawDateFrom) || !ISO_DATE_RE.test(rawDateTo)) {
    return { ok: false, error: 'dateFrom and dateTo must be in YYYY-MM-DD format.' };
  }
  if (rawDateFrom > rawDateTo) {
    return { ok: false, error: 'Start date cannot be later than end date.' };
  }

  const rawLoc = typeof query.locationName === 'string' ? query.locationName.trim() : '';
  const locationName = !rawLoc || isAllToken(rawLoc) ? 'ALL' : rawLoc;

  const rawStatus = typeof query.status === 'string' ? query.status.trim() : 'ALL';
  let status: ViberSalesStatusFilter;
  if (!rawStatus || rawStatus.toUpperCase() === 'ALL') {
    status = 'ALL';
  } else if (rawStatus.toLowerCase() === 'pending') {
    status = 'Pending';
  } else if (rawStatus.toLowerCase() === 'verified') {
    status = 'Verified';
  } else {
    return { ok: false, error: 'status must be "ALL", "Pending", or "Verified".' };
  }

  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 120) : '';

  return {
    ok: true,
    data: {
      dateFrom: rawDateFrom,
      dateTo: rawDateTo,
      locationName,
      status,
      search,
    },
  };
}

function formatDateOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value).trim();
  if (!str) return '';
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

/**
 * Serializes SQL Server DATETIME2 values stored in PH wall-clock time
 * (`DATEADD(HOUR, 8, SYSUTCDATETIME())`) by stripping the trailing 'Z'
 * so the browser renders exact PH wall-clock timestamps without double-offsetting.
 */
export function formatPhWallClockDateTime(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 19);
  }
  const str = String(value).trim();
  if (!str) return null;
  if (str.endsWith('Z')) {
    return str.slice(0, 19);
  }
  return str.length >= 19 ? str.slice(0, 19) : str;
}

function toNum(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function toOptString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function normalizeStatus(value: unknown): ViberSalesStatus {
  return String(value ?? '').trim().toLowerCase() === 'verified' ? 'Verified' : 'Pending';
}

function mapListItem(row: Record<string, unknown>): ViberSalesListItem {
  return {
    eodId: Number(row.eod_id),
    locationName: String(row.locationname ?? '').trim(),
    businessDate: formatDateOnly(row.businessdate),
    status: normalizeStatus(row.status),
    netSales: toNum(row.net_sales),
    targetNetSales: toNum(row.target_net_sales),
    netSalesAchievePct: toNum(row.net_sales_achieve_pct),
    cumNetSales: toNum(row.cum_net_sales),
    monthlyTargetNetSales: toNum(row.monthly_target_net_sales),
    cumAchievePct: toNum(row.cum_achieve_pct),
    customerCount: toNum(row.customer_count),
    apc: toNum(row.apc),
    manHours: toNum(row.man_hours),
    costOfStaff: toNum(row.cost_of_staff),
    csPct: toNum(row.cs_pct),
    allocWastePct: toNum(row.alloc_waste_pct),
    managerName: String(row.manager_name ?? '').trim(),
    remarks: toOptString(row.remarks),
    submittedBy: toOptString(row.submitted_by),
    submittedAt: formatPhWallClockDateTime(row.submitted_at),
    updatedAt: formatPhWallClockDateTime(row.updated_at),
    verifiedBy: toOptString(row.verified_by),
    verifiedAt: formatPhWallClockDateTime(row.verified_at),
  };
}

function mapDetailRow(row: Record<string, unknown>): ViberSalesDetail {
  return {
    ...mapListItem(row),
    lastTransactionTime: toOptString(row.last_transaction_time),
    syncId: toOptString(row.sync_id),
    headqSyncedAt: formatPhWallClockDateTime(row.headq_synced_at),
    headqSyncError: toOptString(row.headq_sync_error),
    scDiscQty: toNum(row.sc_disc_qty),
    scDiscAmt: toNum(row.sc_disc_amt),
    pwdDiscQty: toNum(row.pwd_disc_qty),
    pwdDiscAmt: toNum(row.pwd_disc_amt),
    empDiscQty: toNum(row.emp_disc_qty),
    empDiscAmt: toNum(row.emp_disc_amt),
    donutSoldQty: toNum(row.donut_sold_qty),
    donutSoldAmt: toNum(row.donut_sold_amt),
    beverageQty: toNum(row.beverage_qty),
    beverageAmt: toNum(row.beverage_amt),
    jpopsQty: toNum(row.jpops_qty),
    jpopsAmt: toNum(row.jpops_amt),
    jclubQty: toNum(row.jclub_qty),
    jclubAmt: toNum(row.jclub_amt),
    pastryQty: toNum(row.pastry_qty),
    pastryAmt: toNum(row.pastry_amt),
    jcoolQty: toNum(row.jcool_qty),
    jcoolAmt: toNum(row.jcool_amt),
    familyTreatsQty: toNum(row.family_treats_qty),
    hotFoodQty: toNum(row.hot_food_qty),
    premiumDonutsQty: toNum(row.premium_donuts_qty),
    sigDrinks20gQty: toNum(row.sig_drinks_20g_qty),
    sigDrinks10gQty: toNum(row.sig_drinks_10g_qty),
    merchandiseQty: toNum(row.merchandise_qty),
    merchandiseAmt: toNum(row.merchandise_amt),
    ecoBagQty: toNum(row.eco_bag_qty),
    ecoBagAmt: toNum(row.eco_bag_amt),
    wastePlainWp: toNum(row.waste_plain_wp),
    wasteToppingWt: toNum(row.waste_topping_wt),
    wasteDoughPcs: toNum(row.waste_dough_pcs),
    wasteDoughGrams: toNum(row.waste_dough_grams),
    rawWaste: toNum(row.raw_waste),
    wasteFrozenDough: toNum(row.waste_frozen_dough),
    wasteEstimateWe: toNum(row.waste_estimate_we),
    wastePlainWpl: toNum(row.waste_plain_wpl),
    wasteSalesWs: toNum(row.waste_sales_ws),
    wasteJpopsBoxes: toNum(row.waste_jpops_boxes),
    staffMealPcs: toNum(row.staff_meal_pcs),
    allocSoldQty: toNum(row.alloc_sold_qty),
    allocSoldPct: toNum(row.alloc_sold_pct),
    allocFocQty: toNum(row.alloc_foc_qty),
    allocFocPct: toNum(row.alloc_foc_pct),
    allocWasteQty: toNum(row.alloc_waste_qty),
    allocWastePct: toNum(row.alloc_waste_pct),
    allocBufferQty: toNum(row.alloc_buffer_qty),
    allocBufferPct: toNum(row.alloc_buffer_pct),
    allocVarianceQty: toNum(row.alloc_variance_qty),
    allocVariancePct: toNum(row.alloc_variance_pct),
    allocTransferQty: toNum(row.alloc_transfer_qty),
    allocTransferPct: toNum(row.alloc_transfer_pct),
    allocProducedQty: toNum(row.alloc_produced_qty),
    last4Hours: parseLast4HoursJson(row.last_4_hours_json),
  };
}

const FULL_SELECT_COLUMNS = `
  eod_id,
  locationname,
  businessdate,
  status,
  manager_name,
  remarks,
  verified_by,
  verified_at,
  last_transaction_time,
  submitted_by,
  submitted_at,
  updated_at,
  sync_id,
  headq_synced_at,
  headq_sync_error,
  net_sales,
  target_net_sales,
  net_sales_achieve_pct,
  cum_net_sales,
  monthly_target_net_sales,
  cum_achieve_pct,
  customer_count,
  apc,
  man_hours,
  cost_of_staff,
  cs_pct,
  sc_disc_qty,
  sc_disc_amt,
  pwd_disc_qty,
  pwd_disc_amt,
  emp_disc_qty,
  emp_disc_amt,
  donut_sold_qty,
  donut_sold_amt,
  beverage_qty,
  beverage_amt,
  jpops_qty,
  jpops_amt,
  jclub_qty,
  jclub_amt,
  pastry_qty,
  pastry_amt,
  jcool_qty,
  jcool_amt,
  family_treats_qty,
  hot_food_qty,
  premium_donuts_qty,
  sig_drinks_20g_qty,
  sig_drinks_10g_qty,
  merchandise_qty,
  merchandise_amt,
  eco_bag_qty,
  eco_bag_amt,
  waste_plain_wp,
  waste_topping_wt,
  waste_dough_pcs,
  waste_dough_grams,
  raw_waste,
  waste_frozen_dough,
  waste_estimate_we,
  waste_plain_wpl,
  waste_sales_ws,
  waste_jpops_boxes,
  staff_meal_pcs,
  alloc_sold_qty,
  alloc_sold_pct,
  alloc_foc_qty,
  alloc_foc_pct,
  alloc_waste_qty,
  alloc_waste_pct,
  alloc_buffer_qty,
  alloc_buffer_pct,
  alloc_variance_qty,
  alloc_variance_pct,
  alloc_transfer_qty,
  alloc_transfer_pct,
  alloc_produced_qty,
  last_4_hours_json
`;

async function viberSalesTableExists(pool: sql.ConnectionPool): Promise<boolean> {
  const result = await pool.request().query(`
    SELECT CASE WHEN OBJECT_ID(N'dbo.dts_viber_sales_eod', N'U') IS NOT NULL THEN 1 ELSE 0 END AS exists_flag
  `);
  return Number(result.recordset[0]?.exists_flag ?? 0) === 1;
}

function isMissingTableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes("Invalid object name 'dbo.dts_viber_sales_eod'") || msg.includes('Invalid object name');
}

async function fetchEodDetailById(
  pool: sql.ConnectionPool,
  eodId: number
): Promise<ViberSalesDetail | null> {
  const result = await pool
    .request()
    .input('eodId', sql.Int, eodId)
    .query(`
      SELECT ${FULL_SELECT_COLUMNS}
      FROM dbo.dts_viber_sales_eod
      WHERE eod_id = @eodId
    `);
  if (result.recordset.length === 0) return null;
  return mapDetailRow(result.recordset[0] as Record<string, unknown>);
}

function handleRouteError(res: Response, error: unknown, fallbackMessage: string): void {
  if (isMissingTableError(error)) {
    res.status(503).json({ error: TABLE_MISSING_MSG });
    return;
  }
  console.error(fallbackMessage, error);
  res.status(500).json({ error: fallbackMessage });
}

// Enforce store scope for all /:eodId endpoints (detail, verify, reopen)
viberSalesRouter.param('eodId', async (req: AuthenticatedRequest, res, next, value) => {
  const allowed = req.allowedStoreNames;
  if (!allowed) {
    next();
    return;
  }
  const eodId = parseEodIdParam(value);
  if (!eodId) {
    next();
    return;
  }
  try {
    const pool = await getPool();
    if (!(await viberSalesTableExists(pool))) {
      res.status(503).json({ error: TABLE_MISSING_MSG });
      return;
    }
    const r = await pool
      .request()
      .input('eodId', sql.Int, eodId)
      .query('SELECT locationname FROM dbo.dts_viber_sales_eod WHERE eod_id = @eodId');
    const name = r.recordset[0]?.locationname;
    if (name !== undefined && !isStoreAllowed(allowed, String(name ?? ''))) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }
    next();
  } catch (error) {
    handleRouteError(res, error, 'Failed to verify store access for Viber Sales EOD.');
  }
});

/** GET /api/reports/viber-sales/stores */
viberSalesRouter.get('/stores', listScopedStoresHandler);

/** GET /api/reports/viber-sales */
viberSalesRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const validated = validateListQuery(req.query as Record<string, unknown>);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  const filters = validated.data;

  if (
    filters.locationName !== 'ALL' &&
    !isStoreAllowed(req.allowedStoreNames, filters.locationName)
  ) {
    res.status(403).json({ error: 'You do not have access to this store.' });
    return;
  }

  try {
    const pool = await getPool();
    if (!(await viberSalesTableExists(pool))) {
      res.json({
        tableExists: false,
        filters,
        summary: {
          totalSubmitted: 0,
          pendingCount: 0,
          verifiedCount: 0,
          combinedNetSales: 0,
        },
        records: [],
      });
      return;
    }

    const request = pool
      .request()
      .input('dateFrom', sql.Date, filters.dateFrom)
      .input('dateTo', sql.Date, filters.dateTo);

    const whereClauses: string[] = ['businessdate >= @dateFrom', 'businessdate <= @dateTo'];

    if (filters.locationName !== 'ALL') {
      request.input('locationName', sql.VarChar(50), filters.locationName);
      whereClauses.push('locationname = @locationName');
    } else {
      const scopeSql = allowedStoresSql(request, req.allowedStoreNames, 'locationname');
      if (scopeSql) {
        whereClauses.push(scopeSql.replace(/^AND\s+/i, ''));
      }
    }

    if (filters.status !== 'ALL') {
      request.input('status', sql.VarChar(20), filters.status);
      whereClauses.push('status = @status');
    }

    if (filters.search) {
      request.input('searchLike', sql.NVarChar(130), `%${filters.search}%`);
      whereClauses.push(
        '(locationname LIKE @searchLike OR manager_name LIKE @searchLike OR ISNULL(verified_by, N\'\') LIKE @searchLike OR ISNULL(remarks, N\'\') LIKE @searchLike)'
      );
    }

    const result = await request.query(`
      SELECT
        eod_id,
        locationname,
        businessdate,
        status,
        net_sales,
        target_net_sales,
        net_sales_achieve_pct,
        cum_net_sales,
        monthly_target_net_sales,
        cum_achieve_pct,
        customer_count,
        apc,
        man_hours,
        cost_of_staff,
        cs_pct,
        alloc_waste_pct,
        manager_name,
        remarks,
        submitted_by,
        submitted_at,
        updated_at,
        verified_by,
        verified_at
      FROM dbo.dts_viber_sales_eod
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY businessdate DESC, locationname ASC
    `);

    const records = (result.recordset as Record<string, unknown>[]).map(mapListItem);
    let pendingCount = 0;
    let verifiedCount = 0;
    let combinedNetSales = 0;
    for (const rec of records) {
      if (rec.status === 'Verified') verifiedCount += 1;
      else pendingCount += 1;
      combinedNetSales += rec.netSales;
    }

    res.json({
      tableExists: true,
      filters,
      summary: {
        totalSubmitted: records.length,
        pendingCount,
        verifiedCount,
        combinedNetSales: Math.round((combinedNetSales + Number.EPSILON) * 100) / 100,
      },
      records,
    });
  } catch (error) {
    if (isMissingTableError(error)) {
      res.json({
        tableExists: false,
        filters,
        summary: {
          totalSubmitted: 0,
          pendingCount: 0,
          verifiedCount: 0,
          combinedNetSales: 0,
        },
        records: [],
      });
      return;
    }
    console.error('Error listing Viber Sales EOD records:', error);
    res.status(500).json({ error: 'Failed to load Viber Sales EOD queue.' });
  }
});

/** GET /api/reports/viber-sales/:eodId */
viberSalesRouter.get('/:eodId', async (req: AuthenticatedRequest, res) => {
  const eodId = parseEodIdParam(req.params.eodId);
  if (!eodId) {
    res.status(400).json({ error: 'Valid numeric EOD ID is required.' });
    return;
  }

  try {
    const pool = await getPool();
    if (!(await viberSalesTableExists(pool))) {
      res.status(503).json({ error: TABLE_MISSING_MSG });
      return;
    }

    const record = await fetchEodDetailById(pool, eodId);
    if (!record) {
      res.status(404).json({ error: `Viber Sales EOD report #${eodId} was not found.` });
      return;
    }

    res.json({ record });
  } catch (error) {
    handleRouteError(res, error, `Failed to load Viber Sales EOD report #${eodId}.`);
  }
});

/** POST /api/reports/viber-sales/:eodId/verify */
viberSalesRouter.post('/:eodId/verify', async (req: AuthenticatedRequest, res) => {
  if (!canVerifyOrReopenEod(req.user)) {
    res.status(403).json({
      error: 'Only Area Managers and Admins are authorized to verify and lock Viber Sales EOD reports.',
    });
    return;
  }

  const eodId = parseEodIdParam(req.params.eodId);
  if (!eodId) {
    res.status(400).json({ error: 'Valid numeric EOD ID is required.' });
    return;
  }

  const verifiedBy = resolveVerifierDisplayName(req.user);

  try {
    const pool = await getPool();
    if (!(await viberSalesTableExists(pool))) {
      res.status(503).json({ error: TABLE_MISSING_MSG });
      return;
    }

    const updateResult = await pool
      .request()
      .input('eodId', sql.Int, eodId)
      .input('verifiedBy', sql.NVarChar(120), verifiedBy)
      .query(`
        UPDATE dbo.dts_viber_sales_eod
        SET status = 'Verified',
            verified_by = @verifiedBy,
            verified_at = DATEADD(HOUR, 8, SYSUTCDATETIME()),
            updated_at = DATEADD(HOUR, 8, SYSUTCDATETIME())
        WHERE eod_id = @eodId
          AND status = 'Pending'
      `);

    if ((updateResult.rowsAffected[0] ?? 0) === 0) {
      const existing = await fetchEodDetailById(pool, eodId);
      if (!existing) {
        res.status(404).json({ error: `Viber Sales EOD report #${eodId} no longer exists.` });
        return;
      }
      if (existing.status === 'Verified') {
        res.status(409).json({
          error: existing.verifiedBy
            ? `This EOD report was already verified by ${existing.verifiedBy}.`
            : 'This EOD report is already verified.',
          record: existing,
        });
        return;
      }
      res.status(409).json({
        error: 'Unable to verify EOD report because its status changed. Please refresh.',
        record: existing,
      });
      return;
    }

    const updated = await fetchEodDetailById(pool, eodId);
    res.json({
      message: `EOD report #${eodId} verified and locked.`,
      record: updated,
    });
  } catch (error) {
    handleRouteError(res, error, `Failed to verify Viber Sales EOD report #${eodId}.`);
  }
});

/** POST /api/reports/viber-sales/:eodId/reopen */
viberSalesRouter.post('/:eodId/reopen', async (req: AuthenticatedRequest, res) => {
  if (!canVerifyOrReopenEod(req.user)) {
    res.status(403).json({
      error: 'Only Area Managers and Admins are authorized to reopen verified Viber Sales EOD reports.',
    });
    return;
  }

  const eodId = parseEodIdParam(req.params.eodId);
  if (!eodId) {
    res.status(400).json({ error: 'Valid numeric EOD ID is required.' });
    return;
  }

  try {
    const pool = await getPool();
    if (!(await viberSalesTableExists(pool))) {
      res.status(503).json({ error: TABLE_MISSING_MSG });
      return;
    }

    const updateResult = await pool
      .request()
      .input('eodId', sql.Int, eodId)
      .query(`
        UPDATE dbo.dts_viber_sales_eod
        SET status = 'Pending',
            verified_by = NULL,
            verified_at = NULL,
            updated_at = DATEADD(HOUR, 8, SYSUTCDATETIME())
        WHERE eod_id = @eodId
          AND status = 'Verified'
      `);

    if ((updateResult.rowsAffected[0] ?? 0) === 0) {
      const existing = await fetchEodDetailById(pool, eodId);
      if (!existing) {
        res.status(404).json({ error: `Viber Sales EOD report #${eodId} no longer exists.` });
        return;
      }
      if (existing.status === 'Pending') {
        res.status(409).json({
          error: 'This EOD report is already in Pending status.',
          record: existing,
        });
        return;
      }
      res.status(409).json({
        error: 'Unable to reopen EOD report because its status changed. Please refresh.',
        record: existing,
      });
      return;
    }

    const updated = await fetchEodDetailById(pool, eodId);
    res.json({
      message: `EOD report #${eodId} reopened to Pending status.`,
      record: updated,
    });
  } catch (error) {
    handleRouteError(res, error, `Failed to reopen Viber Sales EOD report #${eodId}.`);
  }
});
