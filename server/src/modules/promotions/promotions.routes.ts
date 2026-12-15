import { Router, type Response } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  applyLocationFilterSql,
  enforceStoreScope,
  listScopedStoresHandler,
  resolveLocationSelection,
  type ResolvedLocationFilter,
} from '../auth/storeScope.js';
import {
  MAX_RAW_ALL_STORES_DAYS,
  addDaysIso,
  checkRawAllStoresGuardrail,
  daysBetweenIso,
  formatDateOnly,
  getAggMenuItemCoverage,
  resolveQueryPlan,
  validateIsoDateRange,
  type QueryPlan,
} from '../menuitem/aggMenuItem.js';
import { fetchPromoSkuTagsByItem } from './promoSkuTags.js';

export const promotionsRouter = Router();

// Protect all Promotions endpoints with requireAuth + RBAC store scoping
promotionsRouter.use(requireAuth);
promotionsRouter.use(enforceStoreScope);

const MAX_PROMO_ITEMS = 200;
const INT_STR_RE = /^-?\d+$/;
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const NUMERIC_SQL_TYPES = new Set(['int', 'bigint', 'smallint', 'tinyint', 'numeric', 'decimal']);

export function parsePromoItemNumbers(body: Record<string, unknown> | undefined): string[] {
  const seen = new Set<string>();
  const items: string[] = [];

  const pushIfValid = (raw: unknown) => {
    const s = String(raw ?? '').trim();
    if (!s || s.toUpperCase() === 'ALL') return;
    if (!seen.has(s) && items.length < MAX_PROMO_ITEMS) {
      seen.add(s);
      items.push(s);
    }
  };

  if (Array.isArray(body?.itemNumbers)) {
    for (const entry of body.itemNumbers) {
      pushIfValid(entry);
    }
  }

  if (items.length === 0 && typeof body?.itemNumber === 'string') {
    pushIfValid(body.itemNumber);
  }

  return items;
}

function bindTypedItemParam(
  request: sql.Request,
  paramName: string,
  code: string,
  numericColumn: boolean,
): boolean {
  if (!numericColumn) {
    request.input(paramName, sql.VarChar(50), code);
    return true;
  }
  if (!INT_STR_RE.test(code)) {
    return false;
  }
  const num = Number(code);
  if (!Number.isSafeInteger(num)) {
    return false;
  }
  if (num >= INT32_MIN && num <= INT32_MAX) {
    request.input(paramName, sql.Int, num);
  } else {
    request.input(paramName, sql.BigInt, num);
  }
  return true;
}

export function applyPromoFilterSql(
  request: sql.Request,
  itemNumbers: string[],
  promoName: string,
  alias = 'd',
  options?: { itemCol?: string; nameCol?: string; numericItemNumber?: boolean },
): string {
  const itemCol = options?.itemCol ?? 'ITEMNUMBER';
  const nameCol = options?.nameCol ?? 'ITEMNAME';
  const numericItemNumber = options?.numericItemNumber ?? false;
  const colRef = alias ? `${alias}.${itemCol}` : itemCol;
  const nameRef = alias ? `${alias}.${nameCol}` : nameCol;

  if (itemNumbers.length > 0) {
    const placeholders: string[] = [];
    for (let idx = 0; idx < itemNumbers.length; idx++) {
      const param = `promoItem${idx}`;
      if (bindTypedItemParam(request, param, itemNumbers[idx]!, numericItemNumber)) {
        placeholders.push(`@${param}`);
      }
    }
    if (placeholders.length === 0) {
      return 'AND 1 = 0';
    }
    return `AND ${colRef} IN (${placeholders.join(', ')})`;
  }

  if (promoName) {
    request.input('promoName', sql.VarChar(255), promoName);
    return `AND ${nameRef} = @promoName`;
  }
  return '';
}

export function shiftIsoDateByYears(isoDate: string, deltaYears: number): string {
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const targetYear = Number(yearStr) + deltaYears;
  const month = Number(monthStr);
  const day = Number(dayStr);
  const maxDayInMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  const safeDay = Math.min(day, maxDayInMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function computeGrowthPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || Math.abs(previous) < 0.005) {
    return null;
  }
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function checkAllStoresCheckDetailsGuardrail(
  locationSelection: ResolvedLocationFilter,
  dateFrom: string,
  dateTo: string,
): string | null {
  const isHeavyMulti =
    locationSelection.isAllStores || locationSelection.selectedLocations.length > 10;
  if (!isHeavyMulti) return null;
  const spanDays = daysBetweenIso(dateFrom, dateTo) + 1;
  if (spanDays <= MAX_RAW_ALL_STORES_DAYS) return null;
  return `Receipt check drill-down across all/many stores is limited to ${MAX_RAW_ALL_STORES_DAYS} days (requested ${spanDays} days). Select a specific store or narrow the date range.`;
}

export function sanitizePromotionsError(
  label: string,
  error: unknown,
): { status: number; error: string } {
  const code = (error as { code?: string } | null)?.code;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (code === 'ETIMEOUT' || /timeout/i.test(msg)) {
    return {
      status: 504,
      error: `Request timed out while loading ${label}. Please narrow the date range or select fewer stores and try again.`,
    };
  }
  return {
    status: 500,
    error: `Failed to retrieve ${label}. Please try again or contact support.`,
  };
}

function handlePromotionsError(res: Response, label: string, error: unknown): void {
  console.error(`Error fetching ${label}:`, error);
  const { status, error: message } = sanitizePromotionsError(label, error);
  res.status(status).json({ error: message });
}

interface DtsDetailsMeta {
  majorCol: string | null;
  familyCol: string | null;
  itemNumberIsNumeric: boolean;
  hasGuestCheckId: boolean;
  hasFcrInvNum: boolean;
  hasTransDatetime: boolean;
  hasNetSales: boolean;
}

interface DtsObjectMeta {
  itemNumCol: string;
  itemNameCol: string;
  majorCol: string;
  familyCol: string | null;
}

interface RawPromoContext {
  dtsMeta: DtsDetailsMeta;
  objMeta: DtsObjectMeta;
  hasDirectMajor: boolean;
  hasDirectFamily: boolean;
  needsObjectJoin: boolean;
  checkCountExpr: string;
  netSalesExpr: string;
}

let cachedDtsMeta: DtsDetailsMeta | null = null;
let cachedDtsObjectMeta: DtsObjectMeta | null = null;

async function resolveDtsDetailsMeta(pool: sql.ConnectionPool): Promise<DtsDetailsMeta> {
  if (cachedDtsMeta) {
    return cachedDtsMeta;
  }

  try {
    const colRes = await pool.request().query(`
      SELECT COLUMN_NAME, DATA_TYPE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo'
        AND TABLE_NAME = 'dts_details'
    `);

    const cols = new Map<string, { name: string; dataType: string }>();
    for (const row of colRes.recordset) {
      const name = String(row.COLUMN_NAME ?? '');
      const dataType = String(row.DATA_TYPE ?? '').toLowerCase();
      cols.set(name.toUpperCase(), { name, dataType });
    }

    const majorCol =
      cols.get('MAJORGROUPNAME')?.name ??
      cols.get('MAJORGROUP')?.name ??
      cols.get('MAJOR_GROUP')?.name ??
      null;

    const familyCol =
      cols.get('FAMILYGROUPNAME')?.name ??
      cols.get('FAMILYGROUP')?.name ??
      cols.get('FAMILY_GROUP')?.name ??
      null;

    const itemNumType = cols.get('ITEMNUMBER')?.dataType ?? '';

    cachedDtsMeta = {
      majorCol,
      familyCol,
      itemNumberIsNumeric: NUMERIC_SQL_TYPES.has(itemNumType),
      hasGuestCheckId: cols.has('GUESTCHECKID'),
      hasFcrInvNum: cols.has('FCRINVNUM'),
      hasTransDatetime: cols.has('TRANSDATETIME'),
      hasNetSales: cols.has('NETSALES'),
    };
    return cachedDtsMeta;
  } catch {
    return {
      majorCol: 'MAJORGROUPNAME',
      familyCol: 'FAMILYGROUPNAME',
      itemNumberIsNumeric: true,
      hasGuestCheckId: true,
      hasFcrInvNum: true,
      hasTransDatetime: true,
      hasNetSales: true,
    };
  }
}

async function resolveDtsObjectMeta(pool: sql.ConnectionPool): Promise<DtsObjectMeta> {
  if (cachedDtsObjectMeta) {
    return cachedDtsObjectMeta;
  }

  try {
    const colRes = await pool.request().query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo'
        AND TABLE_NAME = 'dts_object'
    `);

    const cols = new Map<string, string>();
    for (const row of colRes.recordset) {
      const name = String(row.COLUMN_NAME ?? '');
      cols.set(name.toUpperCase(), name);
    }

    cachedDtsObjectMeta = {
      itemNumCol:
        cols.get('ITEMNUMBER') ??
        cols.get('OBJECTNUMBER') ??
        cols.get('ITEMCODE') ??
        cols.get('ITEM_NUMBER') ??
        'itemnumber',
      itemNameCol:
        cols.get('ITEMNAME') ??
        cols.get('OBJECTNAME') ??
        cols.get('NAME') ??
        cols.get('DESCRIPTION') ??
        cols.get('ITEM_NAME') ??
        'itemname',
      majorCol:
        cols.get('MAJORGROUP') ??
        cols.get('MAJORGROUPNAME') ??
        cols.get('MAJOR_GROUP') ??
        'majorgroup',
      familyCol:
        cols.get('FAMILYGROUP') ??
        cols.get('FAMILYGROUPNAME') ??
        cols.get('FAMILY_GROUP') ??
        null,
    };
    return cachedDtsObjectMeta;
  } catch {
    return {
      itemNumCol: 'itemnumber',
      itemNameCol: 'itemname',
      majorCol: 'majorgroup',
      familyCol: 'familygroup',
    };
  }
}

async function buildRawPromoContext(pool: sql.ConnectionPool): Promise<RawPromoContext> {
  const [dtsMeta, objMeta] = await Promise.all([
    resolveDtsDetailsMeta(pool),
    resolveDtsObjectMeta(pool),
  ]);
  const hasDirectMajor = Boolean(dtsMeta.majorCol);
  const hasDirectFamily = Boolean(dtsMeta.familyCol);
  return {
    dtsMeta,
    objMeta,
    hasDirectMajor,
    hasDirectFamily,
    needsObjectJoin: !hasDirectMajor || !hasDirectFamily,
    checkCountExpr: dtsMeta.hasGuestCheckId
      ? 'COUNT(DISTINCT d.GUESTCHECKID)'
      : dtsMeta.hasFcrInvNum
      ? 'COUNT(DISTINCT d.FCRINVNUM)'
      : 'COUNT(*)',
    netSalesExpr: dtsMeta.hasNetSales ? 'SUM(ISNULL(d.netsales, d.linetotal))' : 'SUM(d.linetotal)',
  };
}

function buildObjLookupCte(objMeta: DtsObjectMeta): string {
  const familyExpr = objMeta.familyCol
    ? `MAX(NULLIF(LTRIM(RTRIM(CAST([${objMeta.familyCol}] AS VARCHAR(100)))), ''))`
    : `CAST(NULL AS VARCHAR(100))`;
  return `
    ObjLookup AS (
      SELECT
        LTRIM(RTRIM(CAST([${objMeta.itemNumCol}] AS VARCHAR(50)))) AS itemnumber,
        MAX(NULLIF(LTRIM(RTRIM(CAST([${objMeta.majorCol}] AS VARCHAR(100)))), '')) AS majorgroup,
        ${familyExpr} AS familygroup
      FROM dbo.dts_object
      GROUP BY LTRIM(RTRIM(CAST([${objMeta.itemNumCol}] AS VARCHAR(50))))
    )
  `;
}

function aggCheckCountSelect(hasCheckCount: boolean, alias = ''): string {
  if (!hasCheckCount) return 'CAST(0 AS INT)';
  const col = alias ? `${alias}.check_count` : 'check_count';
  return `ISNULL(SUM(ISNULL(${col}, 0)), 0)`;
}

// ============================================================================
// SUMMARY QUERY HELPERS (AGGREGATE / HYBRID / RAW — SINGLE QUERY PER SOURCE)
// ============================================================================

interface SummaryRow {
  locationName: string;
  itemNumber: string;
  itemName: string;
  familyGroup: string;
  qty: number;
  amt: number;
  netSales: number;
  checkCount: number;
}

interface DailyTrendRow {
  businessDate: string;
  qty: number;
  amt: number;
  netSales: number;
  checkCount: number;
}

interface SummaryResultSet {
  rows: SummaryRow[];
  dailyTrend: DailyTrendRow[];
}

function splitGroupingSetsSummary(recordset: Array<Record<string, unknown>>): SummaryResultSet {
  const rows: SummaryRow[] = [];
  const dailyTrend: DailyTrendRow[] = [];

  for (const r of recordset) {
    const isSummaryRow = Number(r.isSummaryRow ?? 0) === 1;
    if (isSummaryRow) {
      const locationName = String(r.locationName ?? '').trim();
      const itemNumber = String(r.itemNumber ?? '').trim();
      if (!locationName && !itemNumber) continue;
      rows.push({
        locationName,
        itemNumber,
        itemName: String(r.itemName ?? '').trim(),
        familyGroup: String(r.familyGroup ?? '').trim() || 'Promotion',
        qty: Number(r.qty ?? 0),
        amt: Number(r.amt ?? 0),
        netSales: Number(r.netSales ?? 0),
        checkCount: Number(r.checkCount ?? 0),
      });
    } else if (r.businessDate) {
      dailyTrend.push({
        businessDate: formatDateOnly(r.businessDate),
        qty: Number(r.qty ?? 0),
        amt: Number(r.amt ?? 0),
        netSales: Number(r.netSales ?? 0),
        checkCount: Number(r.checkCount ?? 0),
      });
    }
  }

  return { rows, dailyTrend };
}

async function querySummaryFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
  promoName: string;
  hasCheckCount: boolean;
}): Promise<SummaryResultSet> {
  const { pool, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers, promoName, hasCheckCount } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'a.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, promoName, 'a', {
    itemCol: 'itemnumber',
    nameCol: 'itemname',
    numericItemNumber: false,
  });

  const res = await request.query(`
    SELECT
      GROUPING(a.businessdate) AS isSummaryRow,
      a.businessdate AS businessDate,
      a.locationname AS locationName,
      a.itemnumber AS itemNumber,
      MAX(a.itemname) AS itemName,
      MAX(a.familygroup) AS familyGroup,
      ISNULL(SUM(a.qty), 0) AS qty,
      ISNULL(SUM(a.gross_amount), 0) AS amt,
      ISNULL(SUM(a.net_sales), 0) AS netSales,
      ${aggCheckCountSelect(hasCheckCount, 'a')} AS checkCount
    FROM dbo.agg_daily_menuitem a
    WHERE a.majorgroup = 'Promotion'
      AND a.businessdate BETWEEN @dateFrom AND @dateTo
      ${locWhere}
      ${promoWhere}
    GROUP BY GROUPING SETS (
      (a.locationname, a.itemnumber),
      (a.businessdate)
    )
  `);

  return splitGroupingSetsSummary(res.recordset);
}

async function querySummaryFromRaw(params: {
  pool: sql.ConnectionPool;
  ctx: RawPromoContext;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
  promoName: string;
}): Promise<SummaryResultSet> {
  const { pool, ctx, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers, promoName } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'd.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, promoName, 'd', {
    itemCol: 'ITEMNUMBER',
    nameCol: 'ITEMNAME',
    numericItemNumber: ctx.dtsMeta.itemNumberIsNumeric,
  });

  if (!ctx.needsObjectJoin) {
    const res = await request.query(`
      SELECT
        GROUPING(d.businessdate) AS isSummaryRow,
        d.businessdate AS businessDate,
        d.locationname AS locationName,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        MAX(d.ITEMNAME) AS itemName,
        MAX(d.[${ctx.dtsMeta.familyCol!}]) AS familyGroup,
        ISNULL(SUM(d.LINECOUNT), 0) AS qty,
        ISNULL(SUM(d.linetotal), 0) AS amt,
        ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
        ${ctx.checkCountExpr} AS checkCount
      FROM dbo.dts_details d
      WHERE d.[${ctx.dtsMeta.majorCol!}] = 'Promotion'
        AND d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
        ${locWhere}
        ${promoWhere}
      GROUP BY GROUPING SETS (
        (d.locationname, d.ITEMNUMBER),
        (d.businessdate)
      )
    `);
    return splitGroupingSetsSummary(res.recordset);
  }

  // Aggregate raw rows by ITEMNUMBER first, then join deduplicated dbo.dts_object once
  const rawMajorWhere = ctx.hasDirectMajor ? `AND d.[${ctx.dtsMeta.majorCol!}] = 'Promotion'` : '';
  const rawMajorSelect = ctx.hasDirectMajor
    ? `MAX(CAST(d.[${ctx.dtsMeta.majorCol!}] AS VARCHAR(100)))`
    : `CAST(NULL AS VARCHAR(100))`;
  const rawFamilySelect = ctx.hasDirectFamily
    ? `MAX(CAST(d.[${ctx.dtsMeta.familyCol!}] AS VARCHAR(100)))`
    : `CAST(NULL AS VARCHAR(100))`;

  const res = await request.query(`
    ;WITH RawAgg AS (
      SELECT
        d.businessdate,
        d.locationname,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        MAX(d.ITEMNAME) AS itemName,
        ${rawMajorSelect} AS rawMajor,
        ${rawFamilySelect} AS rawFamily,
        ISNULL(SUM(d.LINECOUNT), 0) AS qty,
        ISNULL(SUM(d.linetotal), 0) AS amt,
        ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
        ${ctx.checkCountExpr} AS checkCount
      FROM dbo.dts_details d
      WHERE d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
        ${rawMajorWhere}
        ${locWhere}
        ${promoWhere}
      GROUP BY d.businessdate, d.locationname, d.ITEMNUMBER
    ),
    ${buildObjLookupCte(ctx.objMeta)},
    Scoped AS (
      SELECT
        r.businessdate,
        r.locationname,
        r.itemNumber,
        r.itemName,
        COALESCE(NULLIF(r.rawFamily, ''), o.familygroup, 'Promotion') AS familyGroup,
        r.qty,
        r.amt,
        r.netSales,
        r.checkCount
      FROM RawAgg r
      LEFT JOIN ObjLookup o ON o.itemnumber = r.itemNumber
      WHERE COALESCE(NULLIF(r.rawMajor, ''), o.majorgroup) = 'Promotion'
    )
    SELECT
      GROUPING(businessdate) AS isSummaryRow,
      businessdate AS businessDate,
      locationname AS locationName,
      itemNumber,
      MAX(itemName) AS itemName,
      MAX(familyGroup) AS familyGroup,
      ISNULL(SUM(qty), 0) AS qty,
      ISNULL(SUM(amt), 0) AS amt,
      ISNULL(SUM(netSales), 0) AS netSales,
      ISNULL(SUM(checkCount), 0) AS checkCount
    FROM Scoped
    GROUP BY GROUPING SETS (
      (locationname, itemNumber),
      (businessdate)
    )
  `);

  return splitGroupingSetsSummary(res.recordset);
}

function mergeSummaryResults(parts: SummaryResultSet[]): SummaryResultSet {
  const rowMap = new Map<string, SummaryRow>();
  const trendMap = new Map<string, DailyTrendRow>();

  for (const part of parts) {
    for (const r of part.rows) {
      const key = `${r.locationName}||${r.itemNumber}`;
      const existing = rowMap.get(key);
      if (existing) {
        existing.qty += r.qty;
        existing.amt += r.amt;
        existing.netSales += r.netSales;
        existing.checkCount += r.checkCount;
        if (r.itemName) existing.itemName = r.itemName;
        if (r.familyGroup && existing.familyGroup === 'Promotion') existing.familyGroup = r.familyGroup;
      } else {
        rowMap.set(key, { ...r });
      }
    }

    for (const t of part.dailyTrend) {
      const existing = trendMap.get(t.businessDate);
      if (existing) {
        existing.qty += t.qty;
        existing.amt += t.amt;
        existing.netSales += t.netSales;
        existing.checkCount += t.checkCount;
      } else {
        trendMap.set(t.businessDate, { ...t });
      }
    }
  }

  const rows = Array.from(rowMap.values()).sort(
    (a, b) => b.amt - a.amt || b.qty - a.qty || a.locationName.localeCompare(b.locationName),
  );
  const dailyTrend = Array.from(trendMap.values()).sort((a, b) =>
    a.businessDate.localeCompare(b.businessDate),
  );
  return { rows, dailyTrend };
}

// ============================================================================
// YOY SLICE HELPERS (SINGLE QUERY PER SLICE VIA GROUPING SETS)
// ============================================================================

interface YoYSlicePart {
  qty: number;
  amt: number;
  netSales: number;
  checkCount: number;
  activeDayCount: number;
  locations: Set<string>;
  promos: Array<{
    itemNumber: string;
    itemName: string;
    qty: number;
    amt: number;
    netSales: number;
    checkCount: number;
  }>;
}

function parseYoYGroupingSets(recordset: Array<Record<string, unknown>>): YoYSlicePart {
  let qty = 0;
  let amt = 0;
  let netSales = 0;
  let checkCount = 0;
  let activeDayCount = 0;
  const locations = new Set<string>();
  const promos: YoYSlicePart['promos'] = [];

  for (const r of recordset) {
    const grpItem = Number(r.grpItem ?? 0);
    const grpLoc = Number(r.grpLoc ?? 0);

    if (grpItem === 1 && grpLoc === 1) {
      qty = Number(r.qty ?? 0);
      amt = Number(r.amt ?? 0);
      netSales = Number(r.netSales ?? 0);
      checkCount = Number(r.checkCount ?? 0);
      activeDayCount = Number(r.activeDayCount ?? 0);
    } else if (grpItem === 0 && grpLoc === 1) {
      const itemNumber = String(r.itemNumber ?? '').trim();
      if (!itemNumber) continue;
      promos.push({
        itemNumber,
        itemName: String(r.itemName ?? '').trim(),
        qty: Number(r.qty ?? 0),
        amt: Number(r.amt ?? 0),
        netSales: Number(r.netSales ?? 0),
        checkCount: Number(r.checkCount ?? 0),
      });
    } else if (grpItem === 1 && grpLoc === 0) {
      const loc = String(r.locationName ?? '').trim();
      if (loc) locations.add(loc);
    }
  }

  return { qty, amt, netSales, checkCount, activeDayCount, locations, promos };
}

async function queryYoYSliceFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
  hasCheckCount: boolean;
}): Promise<YoYSlicePart> {
  const { pool, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers, hasCheckCount } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'a.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, '', 'a', {
    itemCol: 'itemnumber',
    nameCol: 'itemname',
    numericItemNumber: false,
  });

  const res = await request.query(`
    SELECT
      GROUPING(a.itemnumber) AS grpItem,
      GROUPING(a.locationname) AS grpLoc,
      a.itemnumber AS itemNumber,
      a.locationname AS locationName,
      MAX(a.itemname) AS itemName,
      ISNULL(SUM(a.qty), 0) AS qty,
      ISNULL(SUM(a.gross_amount), 0) AS amt,
      ISNULL(SUM(a.net_sales), 0) AS netSales,
      ${aggCheckCountSelect(hasCheckCount, 'a')} AS checkCount,
      COUNT(DISTINCT a.businessdate) AS activeDayCount
    FROM dbo.agg_daily_menuitem a
    WHERE a.majorgroup = 'Promotion'
      AND a.businessdate BETWEEN @dateFrom AND @dateTo
      ${locWhere}
      ${promoWhere}
    GROUP BY GROUPING SETS ((), (a.itemnumber), (a.locationname))
  `);

  return parseYoYGroupingSets(res.recordset);
}

async function queryYoYSliceFromRaw(params: {
  pool: sql.ConnectionPool;
  ctx: RawPromoContext;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
}): Promise<YoYSlicePart> {
  const { pool, ctx, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'd.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, '', 'd', {
    itemCol: 'ITEMNUMBER',
    nameCol: 'ITEMNAME',
    numericItemNumber: ctx.dtsMeta.itemNumberIsNumeric,
  });

  if (ctx.hasDirectMajor) {
    const res = await request.query(`
      SELECT
        GROUPING(d.ITEMNUMBER) AS grpItem,
        GROUPING(d.locationname) AS grpLoc,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        d.locationname AS locationName,
        MAX(d.ITEMNAME) AS itemName,
        ISNULL(SUM(d.LINECOUNT), 0) AS qty,
        ISNULL(SUM(d.linetotal), 0) AS amt,
        ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
        ${ctx.checkCountExpr} AS checkCount,
        COUNT(DISTINCT d.businessdate) AS activeDayCount
      FROM dbo.dts_details d
      WHERE d.[${ctx.dtsMeta.majorCol!}] = 'Promotion'
        AND d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
        ${locWhere}
        ${promoWhere}
      GROUP BY GROUPING SETS ((), (d.ITEMNUMBER), (d.locationname))
    `);
    return parseYoYGroupingSets(res.recordset);
  }

  const res = await request.query(`
    ;WITH RawAgg AS (
      SELECT
        d.businessdate,
        d.locationname,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        MAX(d.ITEMNAME) AS itemName,
        ISNULL(SUM(d.LINECOUNT), 0) AS qty,
        ISNULL(SUM(d.linetotal), 0) AS amt,
        ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
        ${ctx.checkCountExpr} AS checkCount
      FROM dbo.dts_details d
      WHERE d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
        ${locWhere}
        ${promoWhere}
      GROUP BY d.businessdate, d.locationname, d.ITEMNUMBER
    ),
    ${buildObjLookupCte(ctx.objMeta)},
    Scoped AS (
      SELECT r.*
      FROM RawAgg r
      INNER JOIN ObjLookup o ON o.itemnumber = r.itemNumber
      WHERE o.majorgroup = 'Promotion'
    )
    SELECT
      GROUPING(itemNumber) AS grpItem,
      GROUPING(locationname) AS grpLoc,
      itemNumber,
      locationname AS locationName,
      MAX(itemName) AS itemName,
      ISNULL(SUM(qty), 0) AS qty,
      ISNULL(SUM(amt), 0) AS amt,
      ISNULL(SUM(netSales), 0) AS netSales,
      ISNULL(SUM(checkCount), 0) AS checkCount,
      COUNT(DISTINCT businessdate) AS activeDayCount
    FROM Scoped
    GROUP BY GROUPING SETS ((), (itemNumber), (locationname))
  `);

  return parseYoYGroupingSets(res.recordset);
}

function mergeYoYSliceParts(parts: YoYSlicePart[]): YoYSlicePart {
  let qty = 0;
  let amt = 0;
  let netSales = 0;
  let checkCount = 0;
  let activeDayCount = 0;
  const locations = new Set<string>();
  const promoMap = new Map<string, YoYSlicePart['promos'][number]>();

  for (const part of parts) {
    qty += part.qty;
    amt += part.amt;
    netSales += part.netSales;
    checkCount += part.checkCount;
    activeDayCount += part.activeDayCount;
    for (const loc of part.locations) locations.add(loc);
    for (const p of part.promos) {
      const existing = promoMap.get(p.itemNumber);
      if (existing) {
        existing.qty += p.qty;
        existing.amt += p.amt;
        existing.netSales += p.netSales;
        existing.checkCount += p.checkCount;
        if (p.itemName) existing.itemName = p.itemName;
      } else {
        promoMap.set(p.itemNumber, { ...p });
      }
    }
  }

  return {
    qty,
    amt,
    netSales,
    checkCount,
    activeDayCount,
    locations,
    promos: Array.from(promoMap.values()).sort((a, b) => b.amt - a.amt),
  };
}

// ============================================================================
// HOURLY QUERY HELPERS (SINGLE QUERY PER SOURCE; COMBINED SUMMED IN JS)
// ============================================================================

interface RawHourlyPromoRow {
  hour: number;
  itemNumber: string;
  itemName: string;
  qty: number;
  amt: number;
  netSales: number;
  checkCount: number;
}

async function queryHourlyFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
  hasCheckCount: boolean;
}): Promise<RawHourlyPromoRow[]> {
  const { pool, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers, hasCheckCount } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'h.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, '', 'h', {
    itemCol: 'itemnumber',
    nameCol: 'itemname',
    numericItemNumber: false,
  });

  const res = await request.query(`
    SELECT
      h.hour_of_day AS hourOfDay,
      h.itemnumber AS itemNumber,
      MAX(h.itemname) AS itemName,
      ISNULL(SUM(h.qty), 0) AS qty,
      ISNULL(SUM(h.gross_amount), 0) AS amt,
      ISNULL(SUM(h.net_sales), 0) AS netSales,
      ${aggCheckCountSelect(hasCheckCount, 'h')} AS checkCount
    FROM dbo.agg_hourly_menuitem h
    WHERE h.majorgroup = 'Promotion'
      AND h.businessdate BETWEEN @dateFrom AND @dateTo
      ${locWhere}
      ${promoWhere}
    GROUP BY h.hour_of_day, h.itemnumber
  `);

  return res.recordset.map((r) => ({
    hour: Number(r.hourOfDay),
    itemNumber: String(r.itemNumber ?? '').trim(),
    itemName: String(r.itemName ?? '').trim(),
    qty: Number(r.qty ?? 0),
    amt: Number(r.amt ?? 0),
    netSales: Number(r.netSales ?? 0),
    checkCount: Number(r.checkCount ?? 0),
  }));
}

async function queryHourlyFromRaw(params: {
  pool: sql.ConnectionPool;
  ctx: RawPromoContext;
  dateFrom: string;
  dateTo: string;
  locationSelection: ResolvedLocationFilter;
  allowedStores: string[] | undefined;
  itemNumbers: string[];
}): Promise<RawHourlyPromoRow[]> {
  const { pool, ctx, dateFrom, dateTo, locationSelection, allowedStores, itemNumbers } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = applyLocationFilterSql(request, locationSelection, allowedStores, 'd.locationname');
  const promoWhere = applyPromoFilterSql(request, itemNumbers, '', 'd', {
    itemCol: 'ITEMNUMBER',
    nameCol: 'ITEMNAME',
    numericItemNumber: ctx.dtsMeta.itemNumberIsNumeric,
  });

  const querySql = ctx.hasDirectMajor
    ? `
      SELECT
        DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        MAX(d.ITEMNAME) AS itemName,
        ISNULL(SUM(d.LINECOUNT), 0) AS qty,
        ISNULL(SUM(d.linetotal), 0) AS amt,
        ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
        ${ctx.checkCountExpr} AS checkCount
      FROM dbo.dts_details d
      WHERE d.[${ctx.dtsMeta.majorCol!}] = 'Promotion'
        AND d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
        AND d.TRANSDATETIME IS NOT NULL
        ${locWhere}
        ${promoWhere}
      GROUP BY DATEPART(HOUR, d.TRANSDATETIME), d.ITEMNUMBER
    `
    : `
      ;WITH RawHourItem AS (
        SELECT
          DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
          MAX(d.ITEMNAME) AS itemName,
          ISNULL(SUM(d.LINECOUNT), 0) AS qty,
          ISNULL(SUM(d.linetotal), 0) AS amt,
          ISNULL(${ctx.netSalesExpr}, 0) AS netSales,
          ${ctx.checkCountExpr} AS checkCount
        FROM dbo.dts_details d
        WHERE d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSDATETIME IS NOT NULL
          ${locWhere}
          ${promoWhere}
        GROUP BY DATEPART(HOUR, d.TRANSDATETIME), d.ITEMNUMBER
      ),
      ${buildObjLookupCte(ctx.objMeta)}
      SELECT r.*
      FROM RawHourItem r
      INNER JOIN ObjLookup o ON o.itemnumber = r.itemNumber
      WHERE o.majorgroup = 'Promotion'
    `;

  const res = await request.query(querySql);
  return res.recordset.map((r) => ({
    hour: Number(r.hourOfDay),
    itemNumber: String(r.itemNumber ?? '').trim(),
    itemName: String(r.itemName ?? '').trim(),
    qty: Number(r.qty ?? 0),
    amt: Number(r.amt ?? 0),
    netSales: Number(r.netSales ?? 0),
    checkCount: Number(r.checkCount ?? 0),
  }));
}

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/reports/promotions/stores
 * Returns all active physical store locations (IsActive = 1 AND access = 'Store')
 */
promotionsRouter.get('/stores', listScopedStoresHandler);

/**
 * GET /api/reports/promotions/catalog
 * Queries dbo.dts_object WHERE majorgroup = 'Promotion'
 */
promotionsRouter.get('/catalog', async (_req, res) => {
  try {
    const pool = await getPool();
    const objMeta = await resolveDtsObjectMeta(pool);
    const familySelect = objMeta.familyCol
      ? `[${objMeta.familyCol}] AS familyGroup`
      : `'Promotion' AS familyGroup`;

    const [result, tagsByItem] = await Promise.all([
      pool.request().query(`
        SELECT DISTINCT
          LTRIM(RTRIM(CAST([${objMeta.itemNumCol}] AS VARCHAR(50)))) AS itemNumber,
          [${objMeta.itemNameCol}] AS itemName,
          [${objMeta.majorCol}] AS majorGroup,
          ${familySelect}
        FROM dbo.dts_object
        WHERE [${objMeta.majorCol}] = 'Promotion'
        ORDER BY [${objMeta.itemNameCol}] ASC
      `),
      fetchPromoSkuTagsByItem(pool),
    ]);

    const catalog = result.recordset
      .map((r) => {
        const itemNumber = String(r.itemNumber ?? '').trim();
        const campaigns = tagsByItem.get(itemNumber) ?? [];
        const uniqueNames = Array.from(new Set(campaigns.map((c) => c.campaignName)));
        return {
          itemNumber,
          itemName: String(r.itemName ?? '').trim(),
          majorGroup: String(r.majorGroup ?? 'Promotion').trim(),
          familyGroup: String(r.familyGroup ?? 'Promotion').trim(),
          isGeneric: campaigns.length > 0,
          campaignAliases: uniqueNames.join(', '),
          campaigns,
        };
      })
      .filter((item) => item.itemNumber || item.itemName);

    res.json({ promotions: catalog });
  } catch (error) {
    handlePromotionsError(res, 'Promotion catalog', error);
  }
});

/**
 * POST /api/reports/promotions/summary
 * Powered by dbo.agg_daily_menuitem (with hybrid / raw fallback + 31-day ALL STORES guardrail).
 * Uses a single GROUPING SETS query per data source instead of scanning twice.
 */
promotionsRouter.post('/summary', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, promoName } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const dates = validateIsoDateRange(dateFrom, dateTo);
  if (!dates.ok) {
    res.status(400).json({ error: dates.error });
    return;
  }

  const itemNumbers = parsePromoItemNumbers(req.body);
  const trimmedPromoName =
    itemNumbers.length === 0 && typeof promoName === 'string' && promoName.trim()
      ? promoName.trim()
      : '';

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(dates.dateFrom, dates.dateTo, coverage.daily);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      locationSelection,
      'dbo.agg_daily_menuitem',
      coverage.daily,
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    const parts: SummaryResultSet[] = [];
    if (plan.mode === 'aggregate' && plan.aggFrom && plan.aggTo) {
      parts.push(
        await querySummaryFromAgg({
          pool,
          dateFrom: plan.aggFrom,
          dateTo: plan.aggTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
          promoName: trimmedPromoName,
          hasCheckCount: coverage.dailyHasCheckCount,
        }),
      );
    } else if (plan.mode === 'hybrid' && plan.aggFrom && plan.aggTo && plan.rawFrom && plan.rawTo) {
      const ctx = await buildRawPromoContext(pool);
      const [aggPart, rawPart] = await Promise.all([
        querySummaryFromAgg({
          pool,
          dateFrom: plan.aggFrom,
          dateTo: plan.aggTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
          promoName: trimmedPromoName,
          hasCheckCount: coverage.dailyHasCheckCount,
        }),
        querySummaryFromRaw({
          pool,
          ctx,
          dateFrom: plan.rawFrom,
          dateTo: plan.rawTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
          promoName: trimmedPromoName,
        }),
      ]);
      parts.push(aggPart, rawPart);
    } else {
      const ctx = await buildRawPromoContext(pool);
      parts.push(
        await querySummaryFromRaw({
          pool,
          ctx,
          dateFrom: dates.dateFrom,
          dateTo: dates.dateTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
          promoName: trimmedPromoName,
        }),
      );
    }

    const { rows, dailyTrend } = mergeSummaryResults(parts);

    const storeSet = new Set<string>();
    const promoSet = new Set<string>();
    let totalQty = 0;
    let totalAmt = 0;
    let totalNetSales = 0;
    let totalChecks = 0;

    for (const r of rows) {
      if (r.locationName) storeSet.add(r.locationName);
      if (r.itemNumber) promoSet.add(r.itemNumber);
      totalQty += r.qty;
      totalAmt += r.amt;
      totalNetSales += r.netSales;
      totalChecks += r.checkCount;
    }

    res.json({
      filters: {
        locationName: locationSelection.locationLabel,
        locationNames: locationSelection.selectedLocations,
        dateFrom: dates.dateFrom,
        dateTo: dates.dateTo,
        itemNumbers,
        itemNumber: itemNumbers.length === 1 ? itemNumbers[0] : null,
        promoName: trimmedPromoName || null,
      },
      totals: {
        qty: totalQty,
        amt: totalAmt,
        netSales: totalNetSales,
        checkCount: totalChecks,
        activeStoreCount: storeSet.size,
        uniquePromoCount: promoSet.size,
      },
      rows,
      dailyTrend,
    });
  } catch (error) {
    handlePromotionsError(res, 'Promotion summary', error);
  }
});

/**
 * POST /api/reports/promotions/yoy-comparison
 * Same-Period Year-over-Year comparison across 2, 3, or 5 years (or custom periods).
 * Uses dbo.agg_daily_menuitem with a single GROUPING SETS query per slice.
 */
promotionsRouter.post('/yoy-comparison', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, yearsBack, customPeriods } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const dates = validateIsoDateRange(dateFrom, dateTo);
  if (!dates.ok) {
    res.status(400).json({ error: dates.error });
    return;
  }
  const { dateFrom: fromStr, dateTo: toStr } = dates;

  const parsedYears = Number(yearsBack);
  const clampedYears = parsedYears === 2 || parsedYears === 5 ? parsedYears : 3;
  const itemNumbers = parsePromoItemNumbers(req.body);

  type YoYSliceDef = {
    year: number;
    periodLabel: string;
    dateFrom: string;
    dateTo: string;
    dayCount: number;
  };
  let slices: YoYSliceDef[] = [];
  let periodMode: 'same-dates' | 'custom' = 'same-dates';
  let overlapWarning: string | null = null;

  if (Array.isArray(customPeriods) && customPeriods.length > 0) {
    if (customPeriods.length > 5) {
      res.status(400).json({ error: 'At most 5 custom comparison periods are allowed.' });
      return;
    }
    const usedYears = new Set<number>();
    for (let idx = 0; idx < customPeriods.length; idx++) {
      const entry = customPeriods[idx] as Record<string, unknown> | null;
      const pDates = validateIsoDateRange(entry?.dateFrom, entry?.dateTo);
      if (!pDates.ok) {
        res.status(400).json({ error: `Custom period #${idx + 1}: ${pDates.error}` });
        return;
      }
      const rawYear = Number(entry?.year ?? pDates.dateTo.slice(0, 4));
      let uniqueYear =
        Number.isInteger(rawYear) && rawYear > 1900 ? rawYear : Number(pDates.dateTo.slice(0, 4));
      while (usedYears.has(uniqueYear)) {
        uniqueYear += 10000;
      }
      usedYears.add(uniqueYear);
      const customLabel =
        typeof entry?.periodLabel === 'string' && entry.periodLabel.trim()
          ? entry.periodLabel.trim().slice(0, 30)
          : String(pDates.dateTo.slice(0, 4));
      slices.push({
        year: uniqueYear,
        periodLabel: customLabel,
        dateFrom: pDates.dateFrom,
        dateTo: pDates.dateTo,
        dayCount: daysBetweenIso(pDates.dateFrom, pDates.dateTo) + 1,
      });
    }
    slices.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom) || a.dateTo.localeCompare(b.dateTo));
    periodMode = 'custom';

    for (let i = 1; i < slices.length; i++) {
      if (slices[i]!.dateFrom <= slices[i - 1]!.dateTo) {
        overlapWarning = 'Two or more custom comparison periods overlap.';
        break;
      }
    }
  } else {
    const spanDays = daysBetweenIso(fromStr, toStr) + 1;
    if (spanDays > 366) {
      overlapWarning = `Selected range spans ${spanDays} days (> 1 year); shifted year-over-year windows overlap.`;
    }
    slices = Array.from({ length: clampedYears }, (_, idx) => {
      const delta = -(clampedYears - 1 - idx);
      const sliceFrom = shiftIsoDateByYears(fromStr, delta);
      const sliceTo = shiftIsoDateByYears(toStr, delta);
      const endYear = Number(sliceTo.slice(0, 4));
      return {
        year: endYear,
        periodLabel: String(endYear),
        dateFrom: sliceFrom,
        dateTo: sliceTo,
        dayCount: daysBetweenIso(sliceFrom, sliceTo) + 1,
      };
    });
  }

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);

    const plannedSlices: Array<{ slice: YoYSliceDef; plan: QueryPlan }> = [];
    for (const slice of slices) {
      const plan = resolveQueryPlan(slice.dateFrom, slice.dateTo, coverage.daily);
      const guardrailError = checkRawAllStoresGuardrail(
        plan,
        locationSelection,
        'dbo.agg_daily_menuitem',
        coverage.daily,
      );
      if (guardrailError) {
        res.status(400).json({ error: guardrailError });
        return;
      }
      plannedSlices.push({ slice, plan });
    }

    const needsRaw = plannedSlices.some(({ plan }) => plan.mode !== 'aggregate');
    const rawCtx = needsRaw ? await buildRawPromoContext(pool) : null;

    const executeSlice = async ({ slice, plan }: { slice: YoYSliceDef; plan: QueryPlan }) => {
      const parts: YoYSlicePart[] = [];
      if (plan.mode === 'aggregate' && plan.aggFrom && plan.aggTo) {
        parts.push(
          await queryYoYSliceFromAgg({
            pool,
            dateFrom: plan.aggFrom,
            dateTo: plan.aggTo,
            locationSelection,
            allowedStores: req.allowedStoreNames,
            itemNumbers,
            hasCheckCount: coverage.dailyHasCheckCount,
          }),
        );
      } else if (plan.mode === 'hybrid' && plan.aggFrom && plan.aggTo && plan.rawFrom && plan.rawTo) {
        const [aggPart, rawPart] = await Promise.all([
          queryYoYSliceFromAgg({
            pool,
            dateFrom: plan.aggFrom,
            dateTo: plan.aggTo,
            locationSelection,
            allowedStores: req.allowedStoreNames,
            itemNumbers,
            hasCheckCount: coverage.dailyHasCheckCount,
          }),
          queryYoYSliceFromRaw({
            pool,
            ctx: rawCtx!,
            dateFrom: plan.rawFrom,
            dateTo: plan.rawTo,
            locationSelection,
            allowedStores: req.allowedStoreNames,
            itemNumbers,
          }),
        ]);
        parts.push(aggPart, rawPart);
      } else {
        parts.push(
          await queryYoYSliceFromRaw({
            pool,
            ctx: rawCtx!,
            dateFrom: slice.dateFrom,
            dateTo: slice.dateTo,
            locationSelection,
            allowedStores: req.allowedStoreNames,
            itemNumbers,
          }),
        );
      }

      const merged = parts.length === 1 ? parts[0]! : mergeYoYSliceParts(parts);
      const divisorDays = Math.max(slice.dayCount, 1);

      return {
        summary: {
          year: slice.year,
          periodLabel: slice.periodLabel,
          dateFrom: slice.dateFrom,
          dateTo: slice.dateTo,
          dayCount: slice.dayCount,
          activeDayCount: merged.activeDayCount,
          qty: merged.qty,
          amt: merged.amt,
          avgDailyAmt: merged.amt / divisorDays,
          avgDailyQty: merged.qty / divisorDays,
          netSales: merged.netSales,
          checkCount: merged.checkCount,
          activeStoreCount: merged.locations.size,
          uniquePromoCount: merged.promos.length,
        },
        promos: merged.promos,
      };
    };

    // Run aggregate slices concurrently; serialize when any slice hits raw dts_details to protect the 15-connection pool
    const sliceResults = needsRaw
      ? await plannedSlices.reduce<Promise<Array<Awaited<ReturnType<typeof executeSlice>>>>>(
          async (accPromise, item) => {
            const acc = await accPromise;
            acc.push(await executeSlice(item));
            return acc;
          },
          Promise.resolve([]),
        )
      : await Promise.all(plannedSlices.map(executeSlice));

    const years = sliceResults.map((s) => s.summary);
    const latestYear = years[years.length - 1]?.year ?? Number(toStr.slice(0, 4));
    const prevYear = years.length >= 2 ? (years[years.length - 2]?.year ?? null) : null;

    const promoMap = new Map<
      string,
      {
        itemNumber: string;
        itemName: string;
        yearly: Record<number, { qty: number; amt: number; netSales: number; checkCount: number }>;
        totalAmtAllYears: number;
      }
    >();

    for (const slice of sliceResults) {
      const yr = slice.summary.year;
      for (const p of slice.promos) {
        if (!p.itemNumber) continue;
        let entry = promoMap.get(p.itemNumber);
        if (!entry) {
          entry = {
            itemNumber: p.itemNumber,
            itemName: p.itemName || `Promo #${p.itemNumber}`,
            yearly: {},
            totalAmtAllYears: 0,
          };
          promoMap.set(p.itemNumber, entry);
        }
        if (p.itemName) {
          entry.itemName = p.itemName;
        }
        entry.yearly[yr] = {
          qty: p.qty,
          amt: p.amt,
          netSales: p.netSales,
          checkCount: p.checkCount,
        };
        entry.totalAmtAllYears += p.amt;
      }
    }

    const byPromo = Array.from(promoMap.values())
      .map((entry) => {
        const latestMetrics = entry.yearly[latestYear] ?? {
          qty: 0,
          amt: 0,
          netSales: 0,
          checkCount: 0,
        };
        const prevMetrics =
          prevYear !== null
            ? entry.yearly[prevYear] ?? { qty: 0, amt: 0, netSales: 0, checkCount: 0 }
            : { qty: 0, amt: 0, netSales: 0, checkCount: 0 };

        return {
          itemNumber: entry.itemNumber,
          itemName: entry.itemName,
          yearly: entry.yearly,
          latestAmt: latestMetrics.amt,
          prevAmt: prevMetrics.amt,
          latestQty: latestMetrics.qty,
          prevQty: prevMetrics.qty,
          latestChecks: latestMetrics.checkCount,
          prevChecks: prevMetrics.checkCount,
          amtGrowthPct: prevYear !== null ? computeGrowthPct(latestMetrics.amt, prevMetrics.amt) : null,
          qtyGrowthPct: prevYear !== null ? computeGrowthPct(latestMetrics.qty, prevMetrics.qty) : null,
          checkGrowthPct:
            prevYear !== null
              ? computeGrowthPct(latestMetrics.checkCount, prevMetrics.checkCount)
              : null,
          totalAmtAllYears: entry.totalAmtAllYears,
        };
      })
      .sort(
        (a, b) =>
          b.latestAmt - a.latestAmt ||
          b.totalAmtAllYears - a.totalAmtAllYears ||
          a.itemName.localeCompare(b.itemName),
      );

    res.json({
      filters: {
        locationName: locationSelection.locationLabel,
        locationNames: locationSelection.selectedLocations,
        dateFrom: fromStr,
        dateTo: toStr,
        itemNumbers,
        yearsBack: periodMode === 'custom' ? slices.length : clampedYears,
        periodMode,
      },
      years,
      byPromo,
      overlapWarning,
    });
  } catch (error) {
    handlePromotionsError(res, 'Promotion year-over-year comparison', error);
  }
});

/**
 * POST /api/reports/promotions/yoy-detect-dates
 * Searches ±45 days around each prior year's shifted period using dbo.agg_daily_menuitem
 * (with hybrid/raw fallback + 31-day ALL STORES guardrail).
 */
promotionsRouter.post('/yoy-detect-dates', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, yearsBack } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const dates = validateIsoDateRange(dateFrom, dateTo);
  if (!dates.ok) {
    res.status(400).json({ error: dates.error });
    return;
  }
  const { dateFrom: fromStr, dateTo: toStr } = dates;

  const parsedYears = Number(yearsBack);
  const clampedYears = parsedYears === 2 || parsedYears === 5 ? parsedYears : 3;
  const itemNumbers = parsePromoItemNumbers(req.body);
  const SEARCH_BUFFER_DAYS = 45;

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);

    const slices = Array.from({ length: clampedYears }, (_, idx) => {
      const delta = -(clampedYears - 1 - idx);
      const shiftedFrom = shiftIsoDateByYears(fromStr, delta);
      const shiftedTo = shiftIsoDateByYears(toStr, delta);
      const endYear = Number(shiftedTo.slice(0, 4));
      const winFrom = addDaysIso(shiftedFrom, -SEARCH_BUFFER_DAYS);
      const winTo = addDaysIso(shiftedTo, SEARCH_BUFFER_DAYS);
      const plan = delta === 0 ? null : resolveQueryPlan(winFrom, winTo, coverage.daily);
      return { delta, year: endYear, periodLabel: String(endYear), shiftedFrom, shiftedTo, winFrom, winTo, plan };
    });

    for (const s of slices) {
      if (!s.plan) continue;
      const guardrailError = checkRawAllStoresGuardrail(
        s.plan,
        locationSelection,
        'dbo.agg_daily_menuitem',
        coverage.daily,
      );
      if (guardrailError) {
        res.status(400).json({ error: guardrailError });
        return;
      }
    }

    const needsRaw = slices.some((s) => s.plan && s.plan.mode !== 'aggregate');
    const rawCtx = needsRaw ? await buildRawPromoContext(pool) : null;

    const queryDateBoundsAgg = async (winFrom: string, winTo: string) => {
      const reqObj = pool
        .request()
        .input('winFrom', sql.Date, winFrom)
        .input('winTo', sql.Date, winTo);
      const locWhere = applyLocationFilterSql(reqObj, locationSelection, req.allowedStoreNames, 'a.locationname');
      const promoWhere = applyPromoFilterSql(reqObj, itemNumbers, '', 'a', {
        itemCol: 'itemnumber',
        nameCol: 'itemname',
        numericItemNumber: false,
      });
      const r = await reqObj.query(`
        SELECT
          MIN(a.businessdate) AS minDate,
          MAX(a.businessdate) AS maxDate,
          COUNT(DISTINCT a.businessdate) AS activeDays
        FROM dbo.agg_daily_menuitem a
        WHERE a.majorgroup = 'Promotion'
          AND a.businessdate BETWEEN @winFrom AND @winTo
          ${locWhere}
          ${promoWhere}
      `);
      const row = r.recordset[0] ?? {};
      return {
        minDate: row.minDate ? formatDateOnly(row.minDate) : '',
        maxDate: row.maxDate ? formatDateOnly(row.maxDate) : '',
        activeDays: Number(row.activeDays ?? 0),
      };
    };

    const queryDateBoundsRaw = async (winFrom: string, winTo: string) => {
      const ctx = rawCtx!;
      const reqObj = pool
        .request()
        .input('winFrom', sql.Date, winFrom)
        .input('winTo', sql.Date, winTo);
      const locWhere = applyLocationFilterSql(reqObj, locationSelection, req.allowedStoreNames, 'd.locationname');
      const promoWhere = applyPromoFilterSql(reqObj, itemNumbers, '', 'd', {
        itemCol: 'ITEMNUMBER',
        nameCol: 'ITEMNAME',
        numericItemNumber: ctx.dtsMeta.itemNumberIsNumeric,
      });
      const querySql = ctx.hasDirectMajor
        ? `
          SELECT
            MIN(d.businessdate) AS minDate,
            MAX(d.businessdate) AS maxDate,
            COUNT(DISTINCT d.businessdate) AS activeDays
          FROM dbo.dts_details d
          WHERE d.[${ctx.dtsMeta.majorCol!}] = 'Promotion'
            AND d.TRANSACTIONTYPE = 'Item Sale'
            AND d.businessdate BETWEEN @winFrom AND @winTo
            ${locWhere}
            ${promoWhere}
        `
        : `
          ;WITH RawDates AS (
            SELECT DISTINCT
              d.businessdate,
              LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber
            FROM dbo.dts_details d
            WHERE d.TRANSACTIONTYPE = 'Item Sale'
              AND d.businessdate BETWEEN @winFrom AND @winTo
              ${locWhere}
              ${promoWhere}
          ),
          ${buildObjLookupCte(ctx.objMeta)}
          SELECT
            MIN(r.businessdate) AS minDate,
            MAX(r.businessdate) AS maxDate,
            COUNT(DISTINCT r.businessdate) AS activeDays
          FROM RawDates r
          INNER JOIN ObjLookup o ON o.itemnumber = r.itemNumber
          WHERE o.majorgroup = 'Promotion'
        `;
      const r = await reqObj.query(querySql);
      const row = r.recordset[0] ?? {};
      return {
        minDate: row.minDate ? formatDateOnly(row.minDate) : '',
        maxDate: row.maxDate ? formatDateOnly(row.maxDate) : '',
        activeDays: Number(row.activeDays ?? 0),
      };
    };

    const detected = await Promise.all(
      slices.map(async (slice) => {
        if (slice.delta === 0 || !slice.plan) {
          return {
            year: slice.year,
            periodLabel: slice.periodLabel,
            shiftedFrom: slice.shiftedFrom,
            shiftedTo: slice.shiftedTo,
            suggestedFrom: slice.shiftedFrom,
            suggestedTo: slice.shiftedTo,
            activeDays: daysBetweenIso(slice.shiftedFrom, slice.shiftedTo) + 1,
            found: true,
          };
        }

        let minDate = '';
        let maxDate = '';
        let activeDays = 0;

        if (slice.plan.mode === 'aggregate' && slice.plan.aggFrom && slice.plan.aggTo) {
          ({ minDate, maxDate, activeDays } = await queryDateBoundsAgg(slice.plan.aggFrom, slice.plan.aggTo));
        } else if (
          slice.plan.mode === 'hybrid' &&
          slice.plan.aggFrom &&
          slice.plan.aggTo &&
          slice.plan.rawFrom &&
          slice.plan.rawTo
        ) {
          const [aggBounds, rawBounds] = await Promise.all([
            queryDateBoundsAgg(slice.plan.aggFrom, slice.plan.aggTo),
            queryDateBoundsRaw(slice.plan.rawFrom, slice.plan.rawTo),
          ]);
          const mins = [aggBounds.minDate, rawBounds.minDate].filter(Boolean).sort();
          const maxs = [aggBounds.maxDate, rawBounds.maxDate].filter(Boolean).sort();
          minDate = mins[0] ?? '';
          maxDate = maxs[maxs.length - 1] ?? '';
          activeDays = aggBounds.activeDays + rawBounds.activeDays;
        } else {
          ({ minDate, maxDate, activeDays } = await queryDateBoundsRaw(slice.winFrom, slice.winTo));
        }

        const found = Boolean(minDate && maxDate && activeDays > 0);
        return {
          year: slice.year,
          periodLabel: slice.periodLabel,
          shiftedFrom: slice.shiftedFrom,
          shiftedTo: slice.shiftedTo,
          suggestedFrom: found ? minDate : slice.shiftedFrom,
          suggestedTo: found ? maxDate : slice.shiftedTo,
          activeDays,
          found,
        };
      }),
    );

    res.json({
      searchBufferDays: SEARCH_BUFFER_DAYS,
      periods: detected,
    });
  } catch (error) {
    handlePromotionsError(res, 'auto-detected promo run dates', error);
  }
});

/**
 * POST /api/reports/promotions/hourly
 * Powered by dbo.agg_hourly_menuitem (with hybrid/raw fallback + 31-day ALL STORES guardrail).
 * Executes ONE query grouped by (hour, itemnumber) and derives combined hourly totals in JS.
 */
promotionsRouter.post('/hourly', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const dates = validateIsoDateRange(dateFrom, dateTo);
  if (!dates.ok) {
    res.status(400).json({ error: dates.error });
    return;
  }
  const { dateFrom: fromStr, dateTo: toStr } = dates;

  const itemNumbers = parsePromoItemNumbers(req.body);

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(fromStr, toStr, coverage.hourly);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      locationSelection,
      'dbo.agg_hourly_menuitem',
      coverage.hourly,
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    let rawCtx: RawPromoContext | null = null;
    if (plan.mode !== 'aggregate') {
      rawCtx = await buildRawPromoContext(pool);
      if (!rawCtx.dtsMeta.hasTransDatetime) {
        res.json({
          supported: false,
          reason: 'Transaction timestamp (TRANSDATETIME) is not available in dbo.dts_details.',
          filters: {
            locationName: locationSelection.locationLabel,
            locationNames: locationSelection.selectedLocations,
            dateFrom: fromStr,
            dateTo: toStr,
            itemNumbers,
          },
          hourly: [],
          byPromo: [],
        });
        return;
      }
    }

    let rawRows: RawHourlyPromoRow[] = [];
    if (plan.mode === 'aggregate' && plan.aggFrom && plan.aggTo) {
      rawRows = await queryHourlyFromAgg({
        pool,
        dateFrom: plan.aggFrom,
        dateTo: plan.aggTo,
        locationSelection,
        allowedStores: req.allowedStoreNames,
        itemNumbers,
        hasCheckCount: coverage.hourlyHasCheckCount,
      });
    } else if (plan.mode === 'hybrid' && plan.aggFrom && plan.aggTo && plan.rawFrom && plan.rawTo) {
      const [aggRows, tailRows] = await Promise.all([
        queryHourlyFromAgg({
          pool,
          dateFrom: plan.aggFrom,
          dateTo: plan.aggTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
          hasCheckCount: coverage.hourlyHasCheckCount,
        }),
        queryHourlyFromRaw({
          pool,
          ctx: rawCtx!,
          dateFrom: plan.rawFrom,
          dateTo: plan.rawTo,
          locationSelection,
          allowedStores: req.allowedStoreNames,
          itemNumbers,
        }),
      ]);
      rawRows = [...aggRows, ...tailRows];
    } else {
      rawRows = await queryHourlyFromRaw({
        pool,
        ctx: rawCtx!,
        dateFrom: fromStr,
        dateTo: toStr,
        locationSelection,
        allowedStores: req.allowedStoreNames,
        itemNumbers,
      });
    }

    // Build BOTH per-promo hourly series AND combined 0..23 totals in one pass (eliminates double scan)
    const combinedMap = new Map<
      number,
      { hour: number; qty: number; amt: number; netSales: number; checkCount: number }
    >();
    const promoBuckets = new Map<
      string,
      {
        itemNumber: string;
        itemName: string;
        totalAmt: number;
        totalQty: number;
        totalChecks: number;
        hourMap: Map<number, { hour: number; qty: number; amt: number; netSales: number; checkCount: number }>;
      }
    >();

    for (const r of rawRows) {
      const hr = r.hour;
      if (!r.itemNumber || !Number.isInteger(hr) || hr < 0 || hr > 23) continue;

      const comb = combinedMap.get(hr) ?? { hour: hr, qty: 0, amt: 0, netSales: 0, checkCount: 0 };
      comb.qty += r.qty;
      comb.amt += r.amt;
      comb.netSales += r.netSales;
      comb.checkCount += r.checkCount;
      combinedMap.set(hr, comb);

      let entry = promoBuckets.get(r.itemNumber);
      if (!entry) {
        entry = {
          itemNumber: r.itemNumber,
          itemName: r.itemName || `Promo #${r.itemNumber}`,
          totalAmt: 0,
          totalQty: 0,
          totalChecks: 0,
          hourMap: new Map(),
        };
        promoBuckets.set(r.itemNumber, entry);
      }
      if (r.itemName) entry.itemName = r.itemName;

      entry.totalAmt += r.amt;
      entry.totalQty += r.qty;
      entry.totalChecks += r.checkCount;

      const existingHour = entry.hourMap.get(hr) ?? {
        hour: hr,
        qty: 0,
        amt: 0,
        netSales: 0,
        checkCount: 0,
      };
      existingHour.qty += r.qty;
      existingHour.amt += r.amt;
      existingHour.netSales += r.netSales;
      existingHour.checkCount += r.checkCount;
      entry.hourMap.set(hr, existingHour);
    }

    const hourly = Array.from({ length: 24 }, (_, hr) => {
      return (
        combinedMap.get(hr) ?? {
          hour: hr,
          qty: 0,
          amt: 0,
          netSales: 0,
          checkCount: 0,
        }
      );
    });

    const byPromo = Array.from(promoBuckets.values())
      .sort((a, b) => b.totalAmt - a.totalAmt || b.totalQty - a.totalQty)
      .map((entry) => ({
        itemNumber: entry.itemNumber,
        itemName: entry.itemName,
        totalAmt: entry.totalAmt,
        totalQty: entry.totalQty,
        totalChecks: entry.totalChecks,
        hourly: Array.from({ length: 24 }, (_, hr) => {
          return (
            entry.hourMap.get(hr) ?? {
              hour: hr,
              qty: 0,
              amt: 0,
              netSales: 0,
              checkCount: 0,
            }
          );
        }),
      }));

    res.json({
      supported: true,
      filters: {
        locationName: locationSelection.locationLabel,
        locationNames: locationSelection.selectedLocations,
        dateFrom: fromStr,
        dateTo: toStr,
        itemNumbers,
      },
      hourly,
      byPromo,
    });
  } catch (error) {
    handlePromotionsError(res, 'Promotion hourly distribution', error);
  }
});

/**
 * POST /api/reports/promotions/check-details
 * Drill-down into guest checks / receipts where a specific promotion item was sold.
 * Enforces a 31-day cap on ALL/multi-store queries and applies location filters to both self-join sides.
 */
promotionsRouter.post('/check-details', async (req: AuthenticatedRequest, res) => {
  const { itemNumber, itemName, dateFrom, dateTo } = req.body ?? {};

  if (!itemNumber || String(itemNumber).trim() === '') {
    res.status(400).json({ error: 'Promotion Item Number is required for check details.' });
    return;
  }

  const dates = validateIsoDateRange(dateFrom, dateTo);
  if (!dates.ok) {
    res.status(400).json({ error: dates.error });
    return;
  }

  const trimmedItemNumber = String(itemNumber).trim();
  const locationSelection = resolveLocationSelection(req.body) ?? {
    isAllStores: true,
    isMultiStore: true,
    selectedLocations: [],
    locationLabel: 'ALL',
  };

  const guardrailError = checkAllStoresCheckDetailsGuardrail(
    locationSelection,
    dates.dateFrom,
    dates.dateTo,
  );
  if (guardrailError) {
    res.status(400).json({ error: guardrailError });
    return;
  }

  try {
    const pool = await getPool();
    const ctx = await buildRawPromoContext(pool);
    const checkKeyCol = ctx.dtsMeta.hasGuestCheckId ? 'GUESTCHECKID' : 'FCRINVNUM';

    const pairedReq = pool
      .request()
      .input('dateFrom', sql.Date, dates.dateFrom)
      .input('dateTo', sql.Date, dates.dateTo);

    if (!bindTypedItemParam(pairedReq, 'itemNumber', trimmedItemNumber, ctx.dtsMeta.itemNumberIsNumeric)) {
      res.json({
        promo: {
          itemNumber: trimmedItemNumber,
          itemName: typeof itemName === 'string' ? itemName.trim() : '',
          locationName: locationSelection.locationLabel,
          locationNames: locationSelection.selectedLocations,
          dateFrom: dates.dateFrom,
          dateTo: dates.dateTo,
          totalChecksMatched: 0,
          totalPromoQty: 0,
          totalPromoAmt: 0,
        },
        pairedItems: [],
      });
      return;
    }

    const locationFilterPromo = applyLocationFilterSql(
      pairedReq,
      locationSelection,
      req.allowedStoreNames,
      'p.locationname',
    );
    // Reuse the same bound location parameters for the outer self-join table d
    const locationFilterOuter = locationFilterPromo.replace(/\bp\.locationname\b/g, 'd.locationname');

    const rawMajorExpr = ctx.hasDirectMajor
      ? `MAX(CAST(d.[${ctx.dtsMeta.majorCol!}] AS VARCHAR(100)))`
      : `CAST(NULL AS VARCHAR(100))`;
    const rawFamilyExpr = ctx.hasDirectFamily
      ? `MAX(CAST(d.[${ctx.dtsMeta.familyCol!}] AS VARCHAR(100)))`
      : `CAST(NULL AS VARCHAR(100))`;

    const pairedQuery = ctx.needsObjectJoin
      ? `
        ;WITH PromoChecks AS (
          SELECT DISTINCT
            p.locationname,
            p.businessdate,
            p.${checkKeyCol} AS checkKey
          FROM dbo.dts_details p
          WHERE p.businessdate BETWEEN @dateFrom AND @dateTo
            AND p.TRANSACTIONTYPE = 'Item Sale'
            AND p.ITEMNUMBER = @itemNumber
            ${locationFilterPromo}
            AND p.${checkKeyCol} IS NOT NULL
        ),
        PairedAgg AS (
          SELECT
            LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
            MAX(d.ITEMNAME) AS itemName,
            ${rawMajorExpr} AS rawMajor,
            ${rawFamilyExpr} AS rawFamily,
            COUNT(DISTINCT CONCAT(d.locationname, '|', CONVERT(VARCHAR(10), d.businessdate, 120), '|', CAST(d.${checkKeyCol} AS VARCHAR(100)))) AS checkFrequency,
            SUM(d.LINECOUNT) AS totalQty,
            SUM(d.linetotal) AS totalAmt
          FROM dbo.dts_details d
          INNER JOIN PromoChecks pc
            ON d.locationname = pc.locationname
            AND d.businessdate = pc.businessdate
            AND d.${checkKeyCol} = pc.checkKey
          WHERE d.TRANSACTIONTYPE = 'Item Sale'
            AND d.businessdate BETWEEN @dateFrom AND @dateTo
            ${locationFilterOuter}
          GROUP BY d.ITEMNUMBER
        ),
        ${buildObjLookupCte(ctx.objMeta)}
        SELECT
          pa.itemNumber,
          pa.itemName,
          COALESCE(NULLIF(pa.rawMajor, ''), o.majorgroup, 'Uncategorized') AS majorGroup,
          COALESCE(NULLIF(pa.rawFamily, ''), o.familygroup, 'Uncategorized') AS familyGroup,
          pa.checkFrequency,
          pa.totalQty,
          pa.totalAmt
        FROM PairedAgg pa
        LEFT JOIN ObjLookup o ON o.itemnumber = pa.itemNumber
        ORDER BY
          CASE
            WHEN pa.itemNumber = CAST(@itemNumber AS VARCHAR(50)) THEN 0
            WHEN ABS(ISNULL(pa.totalAmt, 0)) < 0.005 THEN 1
            ELSE 2
          END ASC,
          pa.checkFrequency DESC,
          pa.totalQty DESC
      `
      : `
        ;WITH PromoChecks AS (
          SELECT DISTINCT
            p.locationname,
            p.businessdate,
            p.${checkKeyCol} AS checkKey
          FROM dbo.dts_details p
          WHERE p.businessdate BETWEEN @dateFrom AND @dateTo
            AND p.TRANSACTIONTYPE = 'Item Sale'
            AND p.ITEMNUMBER = @itemNumber
            ${locationFilterPromo}
            AND p.${checkKeyCol} IS NOT NULL
        )
        SELECT
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
          MAX(d.ITEMNAME) AS itemName,
          MAX(d.[${ctx.dtsMeta.majorCol!}]) AS majorGroup,
          MAX(d.[${ctx.dtsMeta.familyCol!}]) AS familyGroup,
          COUNT(DISTINCT CONCAT(d.locationname, '|', CONVERT(VARCHAR(10), d.businessdate, 120), '|', CAST(d.${checkKeyCol} AS VARCHAR(100)))) AS checkFrequency,
          SUM(d.LINECOUNT) AS totalQty,
          SUM(d.linetotal) AS totalAmt
        FROM dbo.dts_details d
        INNER JOIN PromoChecks pc
          ON d.locationname = pc.locationname
          AND d.businessdate = pc.businessdate
          AND d.${checkKeyCol} = pc.checkKey
        WHERE d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          ${locationFilterOuter}
        GROUP BY d.ITEMNUMBER
        ORDER BY
          CASE
            WHEN d.ITEMNUMBER = @itemNumber THEN 0
            WHEN ABS(SUM(ISNULL(d.linetotal, 0))) < 0.005 THEN 1
            ELSE 2
          END ASC,
          checkFrequency DESC,
          SUM(d.LINECOUNT) DESC
      `;

    const pairedRes = await pairedReq.query(pairedQuery);

    const pairedItems = pairedRes.recordset.map((r) => {
      const code = String(r.itemNumber ?? '').trim();
      const totalQty = Number(r.totalQty ?? 0);
      const totalAmt = Number(r.totalAmt ?? 0);
      const isSelectedPromo = code === trimmedItemNumber;
      const isZeroPriceBundleItem = !isSelectedPromo && Math.abs(totalAmt) < 0.005;
      return {
        itemNumber: code,
        itemName: String(r.itemName ?? '').trim(),
        majorGroup: String(r.majorGroup ?? '').trim() || 'Uncategorized',
        familyGroup: String(r.familyGroup ?? '').trim() || 'Uncategorized',
        checkFrequency: Number(r.checkFrequency ?? 0),
        totalQty,
        totalAmt,
        isSelectedPromo,
        isZeroPriceBundleItem,
      };
    });

    const targetPromoRow = pairedItems.find((p) => p.isSelectedPromo);

    res.json({
      promo: {
        itemNumber: trimmedItemNumber,
        itemName:
          typeof itemName === 'string' && itemName.trim()
            ? itemName.trim()
            : targetPromoRow?.itemName ?? '',
        locationName: locationSelection.locationLabel,
        locationNames: locationSelection.selectedLocations,
        dateFrom: dates.dateFrom,
        dateTo: dates.dateTo,
        totalChecksMatched: targetPromoRow?.checkFrequency ?? 0,
        totalPromoQty: targetPromoRow?.totalQty ?? 0,
        totalPromoAmt: targetPromoRow?.totalAmt ?? 0,
      },
      pairedItems,
    });
  } catch (error) {
    handlePromotionsError(res, 'Promotion check details', error);
  }
});
