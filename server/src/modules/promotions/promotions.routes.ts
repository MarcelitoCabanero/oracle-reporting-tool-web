import { Router } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  applyLocationFilterSql,
  enforceStoreScope,
  listScopedStoresHandler,
  resolveLocationSelection,
} from '../auth/storeScope.js';
import { fetchPromoSkuTagsByItem } from './promoSkuTags.js';

export const promotionsRouter = Router();

// Protect all Promotions endpoints with requireAuth
promotionsRouter.use(requireAuth);
promotionsRouter.use(enforceStoreScope);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PROMO_ITEMS = 200;

function formatDateOnly(value: unknown): string {
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value ?? '');
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

function parsePromoItemNumbers(body: Record<string, unknown> | undefined): string[] {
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

function applyPromoFilterSql(
  request: sql.Request,
  itemNumbers: string[],
  promoName: string,
  alias = 'd'
): string {
  if (itemNumbers.length > 0) {
    const placeholders = itemNumbers.map((code, idx) => {
      const param = `promoItem${idx}`;
      request.input(param, sql.VarChar(50), code);
      return `@${param}`;
    });
    return `AND CAST(${alias}.Itemnumber AS VARCHAR(50)) IN (${placeholders.join(', ')})`;
  }
  if (promoName) {
    request.input('promoName', sql.VarChar(255), promoName);
    return `AND ${alias}.ITEMNAME = @promoName`;
  }
  return '';
}

function shiftIsoDateByYears(isoDate: string, deltaYears: number): string {
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const targetYear = Number(yearStr) + deltaYears;
  const month = Number(monthStr);
  const day = Number(dayStr);
  const maxDayInMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  const safeDay = Math.min(day, maxDayInMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function shiftIsoDateByDays(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function daysBetweenIso(from: string, to: string): number {
  const fromMs = new Date(`${from}T00:00:00Z`).getTime();
  const toMs = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((toMs - fromMs) / 86_400_000);
}

function computeGrowthPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || Math.abs(previous) < 0.005) {
    return null;
  }
  return ((current - previous) / Math.abs(previous)) * 100;
}

interface DtsDetailsMeta {
  majorCol: string | null;
  familyCol: string | null;
  hasGuestCheckId: boolean;
  hasFcrInvNum: boolean;
  hasTransDatetime: boolean;
  hasRevenueCenterName: boolean;
  hasNetSales: boolean;
}

let cachedDtsMeta: DtsDetailsMeta | null = null;

async function resolveDtsDetailsMeta(pool: sql.ConnectionPool): Promise<DtsDetailsMeta> {
  if (cachedDtsMeta) {
    return cachedDtsMeta;
  }

  try {
    const colRes = await pool.request().query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo'
        AND TABLE_NAME = 'dts_details'
    `);

    const cols = new Map<string, string>();
    for (const row of colRes.recordset) {
      const name = String(row.COLUMN_NAME ?? '');
      cols.set(name.toUpperCase(), name);
    }

    const majorCol =
      cols.get('MAJORGROUPNAME') ??
      cols.get('MAJORGROUP') ??
      cols.get('MAJOR_GROUP') ??
      null;

    const familyCol =
      cols.get('FAMILYGROUPNAME') ??
      cols.get('FAMILYGROUP') ??
      cols.get('FAMILY_GROUP') ??
      null;

    cachedDtsMeta = {
      majorCol,
      familyCol,
      hasGuestCheckId: cols.has('GUESTCHECKID'),
      hasFcrInvNum: cols.has('FCRINVNUM'),
      hasTransDatetime: cols.has('TRANSDATETIME'),
      hasRevenueCenterName: cols.has('REVENUECENTERNAME'),
      hasNetSales: cols.has('NETSALES'),
    };
    return cachedDtsMeta;
  } catch {
    return {
      majorCol: 'MAJORGROUPNAME',
      familyCol: 'FAMILYGROUPNAME',
      hasGuestCheckId: true,
      hasFcrInvNum: true,
      hasTransDatetime: true,
      hasRevenueCenterName: true,
      hasNetSales: true,
    };
  }
}

interface DtsObjectMeta {
  itemNumCol: string;
  itemNameCol: string;
  majorCol: string;
  familyCol: string | null;
}

let cachedDtsObjectMeta: DtsObjectMeta | null = null;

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

    const itemNumCol =
      cols.get('ITEMNUMBER') ??
      cols.get('OBJECTNUMBER') ??
      cols.get('ITEMCODE') ??
      cols.get('ITEM_NUMBER') ??
      'itemnumber';

    const itemNameCol =
      cols.get('ITEMNAME') ??
      cols.get('OBJECTNAME') ??
      cols.get('NAME') ??
      cols.get('DESCRIPTION') ??
      cols.get('ITEM_NAME') ??
      'itemname';

    const majorCol =
      cols.get('MAJORGROUP') ??
      cols.get('MAJORGROUPNAME') ??
      cols.get('MAJOR_GROUP') ??
      'majorgroup';

    const familyCol =
      cols.get('FAMILYGROUP') ??
      cols.get('FAMILYGROUPNAME') ??
      cols.get('FAMILY_GROUP') ??
      null;

    cachedDtsObjectMeta = { itemNumCol, itemNameCol, majorCol, familyCol };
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

/**
 * GET /api/reports/promotions/stores
 * Returns all active physical store locations (IsActive = 1 AND access = 'Store')
 */
promotionsRouter.get('/stores', listScopedStoresHandler);

/**
 * GET /api/reports/promotions/catalog
 * Queries dbo.dts_object WHERE majorgroup = 'Promotion'
 * so the user can filter by promotion name/item before or after generating the report.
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
          CAST([${objMeta.itemNumCol}] AS VARCHAR(50)) AS itemNumber,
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
    console.error('Error fetching promotion catalog from dts_object:', error);
    res.status(500).json({
      error: `Failed to retrieve promotion catalog from dts_object: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/promotions/summary
 * Queries dbo.dts_details for all Promotion items (MAJORGROUPNAME = 'Promotion', TRANSACTIONTYPE = 'Item Sale')
 * Supports single store or ALL stores ('ALL'), multi-select itemNumbers[] (or legacy itemNumber/promoName),
 * and business date range.
 */
promotionsRouter.post('/summary', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, promoName } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  if (!dateFrom || !dateTo) {
    res.status(400).json({ error: 'Date From and Date To are required.' });
    return;
  }

  if (String(dateTo) < String(dateFrom)) {
    res.status(400).json({ error: 'Date To cannot be earlier than Date From.' });
    return;
  }

  const itemNumbers = parsePromoItemNumbers(req.body);
  const trimmedPromoName =
    itemNumbers.length === 0 && typeof promoName === 'string' && promoName.trim()
      ? promoName.trim()
      : '';

  try {
    const pool = await getPool();
    const meta = await resolveDtsDetailsMeta(pool);

    const hasDirectMajor = Boolean(meta.majorCol);
    const hasDirectFamily = Boolean(meta.familyCol);
    const needsObjectJoin = !hasDirectMajor || !hasDirectFamily;

    const majorExpr = hasDirectMajor ? `d.[${meta.majorCol}]` : `o.majorgroup`;
    const familyExpr = hasDirectFamily ? `d.[${meta.familyCol}]` : `o.familygroup`;
    const joinClause = needsObjectJoin
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const checkCountExpr = meta.hasGuestCheckId
      ? `COUNT(DISTINCT d.GUESTCHECKID)`
      : meta.hasFcrInvNum
      ? `COUNT(DISTINCT d.FCRINVNUM)`
      : `COUNT(*)`;

    const netSalesExpr = meta.hasNetSales
      ? `SUM(ISNULL(d.netsales, d.linetotal))`
      : `SUM(d.linetotal)`;

    const summaryReq = pool
      .request()
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);

    const trendReq = pool
      .request()
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);

    const summaryLocationWhere = applyLocationFilterSql(
      summaryReq,
      locationSelection,
      req.allowedStoreNames,
      'd.locationname'
    );
    const trendLocationWhere = applyLocationFilterSql(
      trendReq,
      locationSelection,
      req.allowedStoreNames,
      'd.locationname'
    );

    const summaryPromoWhere = applyPromoFilterSql(summaryReq, itemNumbers, trimmedPromoName, 'd');
    const trendPromoWhere = applyPromoFilterSql(trendReq, itemNumbers, trimmedPromoName, 'd');

    const [summaryRes, trendRes] = await Promise.all([
      summaryReq.query(`
        SELECT
          d.locationname AS locationName,
          d.Itemnumber AS itemNumber,
          d.ITEMNAME AS itemName,
          ${familyExpr} AS familyGroup,
          SUM(d.LINECOUNT) AS qty,
          SUM(d.linetotal) AS amt,
          ${netSalesExpr} AS netSales,
          ${checkCountExpr} AS checkCount
        FROM dbo.dts_details d
        ${joinClause}
        WHERE ${majorExpr} = 'Promotion'
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          ${summaryLocationWhere}
          ${summaryPromoWhere}
        GROUP BY
          d.locationname,
          d.Itemnumber,
          d.ITEMNAME,
          ${familyExpr}
        ORDER BY
          SUM(d.linetotal) DESC,
          SUM(d.LINECOUNT) DESC,
          d.locationname ASC
      `),
      trendReq.query(`
        SELECT
          d.businessdate AS businessDate,
          SUM(d.LINECOUNT) AS qty,
          SUM(d.linetotal) AS amt,
          ${netSalesExpr} AS netSales,
          ${checkCountExpr} AS checkCount
        FROM dbo.dts_details d
        ${joinClause}
        WHERE ${majorExpr} = 'Promotion'
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          ${trendLocationWhere}
          ${trendPromoWhere}
        GROUP BY d.businessdate
        ORDER BY d.businessdate ASC
      `),
    ]);

    const rows = summaryRes.recordset.map((r) => ({
      locationName: String(r.locationName ?? '').trim(),
      itemNumber: String(r.itemNumber ?? '').trim(),
      itemName: String(r.itemName ?? '').trim(),
      familyGroup: String(r.familyGroup ?? '').trim() || 'Promotion',
      qty: Number(r.qty ?? 0),
      amt: Number(r.amt ?? 0),
      netSales: Number(r.netSales ?? 0),
      checkCount: Number(r.checkCount ?? 0),
    }));

    const dailyTrend = trendRes.recordset.map((r) => ({
      businessDate: formatDateOnly(r.businessDate),
      qty: Number(r.qty ?? 0),
      amt: Number(r.amt ?? 0),
      netSales: Number(r.netSales ?? 0),
      checkCount: Number(r.checkCount ?? 0),
    }));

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
        dateFrom,
        dateTo,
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
    console.error('Error fetching Promotions summary:', error);
    res.status(500).json({
      error: `Failed to retrieve Promotion summary: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/promotions/yoy-comparison
 * Same-Period Year-over-Year comparison across the last 2, 3, or 5 years.
 * Runs independent tightly indexed `businessdate BETWEEN` slices per year in parallel
 * to avoid full scans against ~200M-row dbo.dts_details.
 */
promotionsRouter.post('/yoy-comparison', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, yearsBack, customPeriods } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const fromStr = String(dateFrom ?? '').trim();
  const toStr = String(dateTo ?? '').trim();
  if (!ISO_DATE_RE.test(fromStr) || !ISO_DATE_RE.test(toStr)) {
    res.status(400).json({ error: 'Valid Date From and Date To (YYYY-MM-DD) are required.' });
    return;
  }

  if (toStr < fromStr) {
    res.status(400).json({ error: 'Date To cannot be earlier than Date From.' });
    return;
  }

  const parsedYears = Number(yearsBack);
  const clampedYears = parsedYears === 2 || parsedYears === 5 ? parsedYears : 3;
  const itemNumbers = parsePromoItemNumbers(req.body);

  // Build comparison slices: either custom per-year periods or auto-shifted same calendar dates
  type YoYSliceDef = { year: number; periodLabel: string; dateFrom: string; dateTo: string; dayCount: number };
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
      const pFrom = String(entry?.dateFrom ?? '').trim();
      const pTo = String(entry?.dateTo ?? '').trim();
      if (!ISO_DATE_RE.test(pFrom) || !ISO_DATE_RE.test(pTo)) {
        res.status(400).json({ error: `Custom period #${idx + 1} requires valid YYYY-MM-DD dates.` });
        return;
      }
      if (pTo < pFrom) {
        res.status(400).json({ error: `Custom period #${idx + 1}: Date To cannot be earlier than Date From.` });
        return;
      }
      const rawYear = Number(entry?.year ?? pTo.slice(0, 4));
      let uniqueYear = Number.isInteger(rawYear) && rawYear > 1900 ? rawYear : Number(pTo.slice(0, 4));
      while (usedYears.has(uniqueYear)) {
        uniqueYear += 10000;
      }
      usedYears.add(uniqueYear);
      const customLabel =
        typeof entry?.periodLabel === 'string' && entry.periodLabel.trim()
          ? entry.periodLabel.trim().slice(0, 30)
          : String(pTo.slice(0, 4));
      slices.push({
        year: uniqueYear,
        periodLabel: customLabel,
        dateFrom: pFrom,
        dateTo: pTo,
        dayCount: daysBetweenIso(pFrom, pTo) + 1,
      });
    }
    // Sort chronologically (oldest -> latest)
    slices.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom) || a.dateTo.localeCompare(b.dateTo));
    periodMode = 'custom';

    // Check if adjacent custom windows overlap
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
    const meta = await resolveDtsDetailsMeta(pool);

    const hasDirectMajor = Boolean(meta.majorCol);
    const majorExpr = hasDirectMajor ? `d.[${meta.majorCol}]` : `o.majorgroup`;
    const joinClause = !hasDirectMajor
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const checkCountExpr = meta.hasGuestCheckId
      ? `COUNT(DISTINCT d.GUESTCHECKID)`
      : meta.hasFcrInvNum
      ? `COUNT(DISTINCT d.FCRINVNUM)`
      : `COUNT(*)`;

    const netSalesExpr = meta.hasNetSales
      ? `SUM(ISNULL(d.netsales, d.linetotal))`
      : `SUM(d.linetotal)`;

    const sliceResults = await Promise.all(
      slices.map(async (slice) => {
        const generalReq = pool
          .request()
          .input('dateFrom', sql.Date, slice.dateFrom)
          .input('dateTo', sql.Date, slice.dateTo);

        const promoReq = pool
          .request()
          .input('dateFrom', sql.Date, slice.dateFrom)
          .input('dateTo', sql.Date, slice.dateTo);

        const generalLocWhere = applyLocationFilterSql(
          generalReq,
          locationSelection,
          req.allowedStoreNames,
          'd.locationname'
        );
        const promoLocWhere = applyLocationFilterSql(
          promoReq,
          locationSelection,
          req.allowedStoreNames,
          'd.locationname'
        );

        const generalPromoWhere = applyPromoFilterSql(generalReq, itemNumbers, '', 'd');
        const promoFilterWhere = applyPromoFilterSql(promoReq, itemNumbers, '', 'd');

        const [generalRes, promoRes] = await Promise.all([
          generalReq.query(`
            SELECT
              ISNULL(SUM(d.LINECOUNT), 0) AS qty,
              ISNULL(SUM(d.linetotal), 0) AS amt,
              ISNULL(${netSalesExpr}, 0) AS netSales,
              ${checkCountExpr} AS checkCount,
              COUNT(DISTINCT d.locationname) AS activeStoreCount,
              COUNT(DISTINCT CAST(d.Itemnumber AS VARCHAR(50))) AS uniquePromoCount,
              COUNT(DISTINCT d.businessdate) AS activeDayCount
            FROM dbo.dts_details d
            ${joinClause}
            WHERE ${majorExpr} = 'Promotion'
              AND d.TRANSACTIONTYPE = 'Item Sale'
              AND d.businessdate BETWEEN @dateFrom AND @dateTo
              ${generalLocWhere}
              ${generalPromoWhere}
          `),
          promoReq.query(`
            SELECT
              CAST(d.Itemnumber AS VARCHAR(50)) AS itemNumber,
              MAX(d.ITEMNAME) AS itemName,
              ISNULL(SUM(d.LINECOUNT), 0) AS qty,
              ISNULL(SUM(d.linetotal), 0) AS amt,
              ISNULL(${netSalesExpr}, 0) AS netSales,
              ${checkCountExpr} AS checkCount
            FROM dbo.dts_details d
            ${joinClause}
            WHERE ${majorExpr} = 'Promotion'
              AND d.TRANSACTIONTYPE = 'Item Sale'
              AND d.businessdate BETWEEN @dateFrom AND @dateTo
              ${promoLocWhere}
              ${promoFilterWhere}
            GROUP BY CAST(d.Itemnumber AS VARCHAR(50))
            ORDER BY SUM(d.linetotal) DESC
          `),
        ]);

        const g = generalRes.recordset[0] ?? {};
        const qty = Number(g.qty ?? 0);
        const amt = Number(g.amt ?? 0);
        const activeDayCount = Number(g.activeDayCount ?? 0);
        const divisorDays = Math.max(slice.dayCount, 1);
        return {
          summary: {
            year: slice.year,
            periodLabel: slice.periodLabel,
            dateFrom: slice.dateFrom,
            dateTo: slice.dateTo,
            dayCount: slice.dayCount,
            activeDayCount,
            qty,
            amt,
            avgDailyAmt: amt / divisorDays,
            avgDailyQty: qty / divisorDays,
            netSales: Number(g.netSales ?? 0),
            checkCount: Number(g.checkCount ?? 0),
            activeStoreCount: Number(g.activeStoreCount ?? 0),
            uniquePromoCount: Number(g.uniquePromoCount ?? 0),
          },
          promos: promoRes.recordset.map((r) => ({
            itemNumber: String(r.itemNumber ?? '').trim(),
            itemName: String(r.itemName ?? '').trim(),
            qty: Number(r.qty ?? 0),
            amt: Number(r.amt ?? 0),
            netSales: Number(r.netSales ?? 0),
            checkCount: Number(r.checkCount ?? 0),
          })),
        };
      })
    );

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
        // Prefer latest non-empty itemName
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
          a.itemName.localeCompare(b.itemName)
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
    console.error('Error fetching Promotions Year-by-Year comparison:', error);
    res.status(500).json({
      error: `Failed to retrieve Promotion year-over-year comparison: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/promotions/yoy-detect-dates
 * Searches ±45 days around each prior year's shifted period (scoped to selected store(s) and promo SKU(s))
 * to suggest actual promo run dates when launch dates shift year-to-year (e.g. Mar 14-15 vs Mar 20-21).
 */
promotionsRouter.post('/yoy-detect-dates', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo, yearsBack } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const fromStr = String(dateFrom ?? '').trim();
  const toStr = String(dateTo ?? '').trim();
  if (!ISO_DATE_RE.test(fromStr) || !ISO_DATE_RE.test(toStr) || toStr < fromStr) {
    res.status(400).json({ error: 'Valid Date From and Date To (YYYY-MM-DD) are required.' });
    return;
  }

  const parsedYears = Number(yearsBack);
  const clampedYears = parsedYears === 2 || parsedYears === 5 ? parsedYears : 3;
  const itemNumbers = parsePromoItemNumbers(req.body);
  const SEARCH_BUFFER_DAYS = 45;

  try {
    const pool = await getPool();
    const meta = await resolveDtsDetailsMeta(pool);
    const hasDirectMajor = Boolean(meta.majorCol);
    const majorExpr = hasDirectMajor ? `d.[${meta.majorCol}]` : `o.majorgroup`;
    const joinClause = !hasDirectMajor
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const slices = Array.from({ length: clampedYears }, (_, idx) => {
      const delta = -(clampedYears - 1 - idx);
      const shiftedFrom = shiftIsoDateByYears(fromStr, delta);
      const shiftedTo = shiftIsoDateByYears(toStr, delta);
      const endYear = Number(shiftedTo.slice(0, 4));
      return { delta, year: endYear, periodLabel: String(endYear), shiftedFrom, shiftedTo };
    });

    const detected = await Promise.all(
      slices.map(async (slice) => {
        // Keep the latest (current) slice anchored to the user's selected dates
        if (slice.delta === 0) {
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

        const winFrom = shiftIsoDateByDays(slice.shiftedFrom, -SEARCH_BUFFER_DAYS);
        const winTo = shiftIsoDateByDays(slice.shiftedTo, SEARCH_BUFFER_DAYS);

        const detectReq = pool
          .request()
          .input('winFrom', sql.Date, winFrom)
          .input('winTo', sql.Date, winTo);

        const locWhere = applyLocationFilterSql(
          detectReq,
          locationSelection,
          req.allowedStoreNames,
          'd.locationname'
        );
        const promoWhere = applyPromoFilterSql(detectReq, itemNumbers, '', 'd');

        const detectRes = await detectReq.query(`
          SELECT
            MIN(d.businessdate) AS minDate,
            MAX(d.businessdate) AS maxDate,
            COUNT(DISTINCT d.businessdate) AS activeDays
          FROM dbo.dts_details d
          ${joinClause}
          WHERE ${majorExpr} = 'Promotion'
            AND d.TRANSACTIONTYPE = 'Item Sale'
            AND d.businessdate BETWEEN @winFrom AND @winTo
            ${locWhere}
            ${promoWhere}
        `);

        const row = detectRes.recordset[0] ?? {};
        const minDate = row.minDate ? formatDateOnly(row.minDate) : '';
        const maxDate = row.maxDate ? formatDateOnly(row.maxDate) : '';
        const activeDays = Number(row.activeDays ?? 0);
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
      })
    );

    res.json({
      searchBufferDays: SEARCH_BUFFER_DAYS,
      periods: detected,
    });
  } catch (error) {
    console.error('Error auto-detecting prior promo run dates:', error);
    res.status(500).json({
      error: `Failed to auto-detect promo run dates: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/promotions/hourly
 * Hourly distribution (00..23 via DATEPART(HOUR, TRANSDATETIME)) for selected promos,
 * returning both Combined totals and per-promo series for instant client-side isolation.
 */
promotionsRouter.post('/hourly', async (req: AuthenticatedRequest, res) => {
  const { dateFrom, dateTo } = req.body ?? {};
  const locationSelection = resolveLocationSelection(req.body);

  if (!locationSelection) {
    res.status(400).json({ error: 'Store / Location selection is required.' });
    return;
  }

  const fromStr = String(dateFrom ?? '').trim();
  const toStr = String(dateTo ?? '').trim();
  if (!ISO_DATE_RE.test(fromStr) || !ISO_DATE_RE.test(toStr)) {
    res.status(400).json({ error: 'Valid Date From and Date To (YYYY-MM-DD) are required.' });
    return;
  }

  if (toStr < fromStr) {
    res.status(400).json({ error: 'Date To cannot be earlier than Date From.' });
    return;
  }

  const itemNumbers = parsePromoItemNumbers(req.body);

  try {
    const pool = await getPool();
    const meta = await resolveDtsDetailsMeta(pool);

    if (!meta.hasTransDatetime) {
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

    const hasDirectMajor = Boolean(meta.majorCol);
    const majorExpr = hasDirectMajor ? `d.[${meta.majorCol}]` : `o.majorgroup`;
    const joinClause = !hasDirectMajor
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const checkCountExpr = meta.hasGuestCheckId
      ? `COUNT(DISTINCT d.GUESTCHECKID)`
      : meta.hasFcrInvNum
      ? `COUNT(DISTINCT d.FCRINVNUM)`
      : `COUNT(*)`;

    const netSalesExpr = meta.hasNetSales
      ? `SUM(ISNULL(d.netsales, d.linetotal))`
      : `SUM(d.linetotal)`;

    const combinedReq = pool
      .request()
      .input('dateFrom', sql.Date, fromStr)
      .input('dateTo', sql.Date, toStr);

    const perPromoReq = pool
      .request()
      .input('dateFrom', sql.Date, fromStr)
      .input('dateTo', sql.Date, toStr);

    const combinedLocWhere = applyLocationFilterSql(
      combinedReq,
      locationSelection,
      req.allowedStoreNames,
      'd.locationname'
    );
    const perPromoLocWhere = applyLocationFilterSql(
      perPromoReq,
      locationSelection,
      req.allowedStoreNames,
      'd.locationname'
    );

    const combinedPromoWhere = applyPromoFilterSql(combinedReq, itemNumbers, '', 'd');
    const perPromoFilterWhere = applyPromoFilterSql(perPromoReq, itemNumbers, '', 'd');

    const [combinedRes, perPromoRes] = await Promise.all([
      combinedReq.query(`
        SELECT
          DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
          ISNULL(SUM(d.LINECOUNT), 0) AS qty,
          ISNULL(SUM(d.linetotal), 0) AS amt,
          ISNULL(${netSalesExpr}, 0) AS netSales,
          ${checkCountExpr} AS checkCount
        FROM dbo.dts_details d
        ${joinClause}
        WHERE ${majorExpr} = 'Promotion'
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSDATETIME IS NOT NULL
          ${combinedLocWhere}
          ${combinedPromoWhere}
        GROUP BY DATEPART(HOUR, d.TRANSDATETIME)
        ORDER BY hourOfDay ASC
      `),
      perPromoReq.query(`
        SELECT
          DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
          CAST(d.Itemnumber AS VARCHAR(50)) AS itemNumber,
          MAX(d.ITEMNAME) AS itemName,
          ISNULL(SUM(d.LINECOUNT), 0) AS qty,
          ISNULL(SUM(d.linetotal), 0) AS amt,
          ISNULL(${netSalesExpr}, 0) AS netSales,
          ${checkCountExpr} AS checkCount
        FROM dbo.dts_details d
        ${joinClause}
        WHERE ${majorExpr} = 'Promotion'
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSDATETIME IS NOT NULL
          ${perPromoLocWhere}
          ${perPromoFilterWhere}
        GROUP BY
          DATEPART(HOUR, d.TRANSDATETIME),
          CAST(d.Itemnumber AS VARCHAR(50))
      `),
    ]);

    const combinedMap = new Map<
      number,
      { hour: number; qty: number; amt: number; netSales: number; checkCount: number }
    >();
    for (const r of combinedRes.recordset) {
      const hr = Number(r.hourOfDay);
      if (!Number.isInteger(hr) || hr < 0 || hr > 23) continue;
      combinedMap.set(hr, {
        hour: hr,
        qty: Number(r.qty ?? 0),
        amt: Number(r.amt ?? 0),
        netSales: Number(r.netSales ?? 0),
        checkCount: Number(r.checkCount ?? 0),
      });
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

    for (const r of perPromoRes.recordset) {
      const hr = Number(r.hourOfDay);
      const code = String(r.itemNumber ?? '').trim();
      const name = String(r.itemName ?? '').trim();
      if (!code || !Number.isInteger(hr) || hr < 0 || hr > 23) continue;

      let entry = promoBuckets.get(code);
      if (!entry) {
        entry = {
          itemNumber: code,
          itemName: name || `Promo #${code}`,
          totalAmt: 0,
          totalQty: 0,
          totalChecks: 0,
          hourMap: new Map(),
        };
        promoBuckets.set(code, entry);
      }
      if (name) entry.itemName = name;

      const qty = Number(r.qty ?? 0);
      const amt = Number(r.amt ?? 0);
      const netSales = Number(r.netSales ?? 0);
      const checkCount = Number(r.checkCount ?? 0);

      entry.totalAmt += amt;
      entry.totalQty += qty;
      entry.totalChecks += checkCount;
      entry.hourMap.set(hr, { hour: hr, qty, amt, netSales, checkCount });
    }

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
    console.error('Error fetching Promotions hourly distribution:', error);
    res.status(500).json({
      error: `Failed to retrieve Promotion hourly distribution: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/promotions/check-details
 * Drill-down into guest checks / receipts where a specific promotion item was sold.
 * Returns Target Promotion, Bundled (zero-price component), and Co-Sold items on those receipts.
 */
promotionsRouter.post('/check-details', async (req: AuthenticatedRequest, res) => {
  const { itemNumber, itemName, dateFrom, dateTo } = req.body ?? {};

  if (!itemNumber || String(itemNumber).trim() === '') {
    res.status(400).json({ error: 'Promotion Item Number is required for check details.' });
    return;
  }

  if (!dateFrom || !dateTo) {
    res.status(400).json({ error: 'Date From and Date To are required.' });
    return;
  }

  const trimmedItemNumber = String(itemNumber).trim();
  const locationSelection = resolveLocationSelection(req.body) ?? {
    isAllStores: true,
    isMultiStore: true,
    selectedLocations: [],
    locationLabel: 'ALL',
  };

  try {
    const pool = await getPool();
    const meta = await resolveDtsDetailsMeta(pool);

    const hasDirectMajor = Boolean(meta.majorCol);
    const hasDirectFamily = Boolean(meta.familyCol);
    const needsObjectJoin = !hasDirectMajor || !hasDirectFamily;

    const majorExpr = hasDirectMajor ? `d.[${meta.majorCol}]` : `o.majorgroup`;
    const familyExpr = hasDirectFamily ? `d.[${meta.familyCol}]` : `o.familygroup`;
    const joinClause = needsObjectJoin
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const checkKeyCol = meta.hasGuestCheckId ? 'GUESTCHECKID' : 'FCRINVNUM';

    const pairedReq = pool
      .request()
      .input('itemNumber', sql.VarChar(50), trimmedItemNumber)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);
    const locationFilterPromo = applyLocationFilterSql(
      pairedReq,
      locationSelection,
      req.allowedStoreNames,
      'p.locationname'
    );

    // Paired, Bundled, and Co-Sold items across ALL checks that contained this promotion item
    const pairedQuery = `
      ;WITH PromoChecks AS (
        SELECT DISTINCT
          p.locationname,
          p.businessdate,
          p.${checkKeyCol} AS checkKey
        FROM dbo.dts_details p
        WHERE p.businessdate BETWEEN @dateFrom AND @dateTo
          AND p.TRANSACTIONTYPE = 'Item Sale'
          AND CAST(p.ITEMNUMBER AS VARCHAR(50)) = @itemNumber
          ${locationFilterPromo}
          AND p.${checkKeyCol} IS NOT NULL
      )
      SELECT
        CAST(d.ITEMNUMBER AS VARCHAR(50)) AS itemNumber,
        d.ITEMNAME AS itemName,
        ${majorExpr} AS majorGroup,
        ${familyExpr} AS familyGroup,
        COUNT(DISTINCT CONCAT(d.locationname, '|', CONVERT(VARCHAR(10), d.businessdate, 120), '|', CAST(d.${checkKeyCol} AS VARCHAR(100)))) AS checkFrequency,
        SUM(d.LINECOUNT) AS totalQty,
        SUM(d.linetotal) AS totalAmt
      FROM dbo.dts_details d
      INNER JOIN PromoChecks pc
        ON d.locationname = pc.locationname
        AND d.businessdate = pc.businessdate
        AND d.${checkKeyCol} = pc.checkKey
      ${joinClause}
      WHERE d.TRANSACTIONTYPE = 'Item Sale'
        AND d.businessdate BETWEEN @dateFrom AND @dateTo
      GROUP BY
        CAST(d.ITEMNUMBER AS VARCHAR(50)),
        d.ITEMNAME,
        ${majorExpr},
        ${familyExpr}
      ORDER BY
        CASE
          WHEN CAST(d.ITEMNUMBER AS VARCHAR(50)) = @itemNumber THEN 0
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
        dateFrom,
        dateTo,
        totalChecksMatched: targetPromoRow?.checkFrequency ?? 0,
        totalPromoQty: targetPromoRow?.totalQty ?? 0,
        totalPromoAmt: targetPromoRow?.totalAmt ?? 0,
      },
      pairedItems,
    });
  } catch (error) {
    console.error('Error fetching Promotion check details:', error);
    res.status(500).json({
      error: `Failed to retrieve Promotion check details: ${(error as Error).message}`,
    });
  }
});
