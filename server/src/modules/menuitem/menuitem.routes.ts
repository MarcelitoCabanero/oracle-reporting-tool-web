import { Router } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  allowedStoresSql,
  enforceStoreScope,
  isAllToken,
  listScopedStoresHandler,
} from '../auth/storeScope.js';

export const menuItemRouter = Router();

// Protect all Menu Item endpoints with requireAuth + RBAC store scoping
menuItemRouter.use(requireAuth);
menuItemRouter.use(enforceStoreScope);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RAW_ALL_STORES_DAYS = 31;
const MAX_HYBRID_TRAILING_DAYS = 7;
const COVERAGE_CACHE_TTL_MS = 60_000;
const CATEGORY_MAP_CACHE_TTL_MS = 300_000;

interface SalesTargetCategoryDef {
  categoryCode: string;
  categoryName: string;
  sortOrder: number;
}

interface SalesTargetCategoryRule {
  categoryCode: string;
  matchType: 'ITEMNUMBER' | 'FAMILYGROUP' | 'MAJORGROUP' | 'ITEMNAME_LIKE';
  matchValue: string;
  priority: number;
}

interface CategoryMapCache {
  checkedAt: number;
  categories: SalesTargetCategoryDef[];
  rules: SalesTargetCategoryRule[];
}

// Default Sales Target categories & priority rules (mirrors database/002_create_sales_target_schema.sql)
const DEFAULT_SALES_TARGET_CATEGORIES: SalesTargetCategoryDef[] = [
  { categoryCode: 'DONUT', categoryName: 'DONUT', sortOrder: 1 },
  { categoryCode: 'JCLUB', categoryName: 'J.CLUB', sortOrder: 2 },
  { categoryCode: 'JPOPS', categoryName: 'J.POPS', sortOrder: 3 },
  { categoryCode: 'BEVERAGE', categoryName: 'BEVERAGE', sortOrder: 4 },
  { categoryCode: 'JCOOL', categoryName: 'J.COOL', sortOrder: 5 },
  { categoryCode: 'PASTRY_PASTA', categoryName: 'PASTRY PASTA', sortOrder: 6 },
  { categoryCode: 'FOOD', categoryName: 'FOOD', sortOrder: 7 },
  { categoryCode: 'BREWBOX', categoryName: 'BREWBOX', sortOrder: 8 },
];

const DEFAULT_SALES_TARGET_RULES: SalesTargetCategoryRule[] = [
  { categoryCode: 'JPOPS', matchType: 'ITEMNUMBER', matchValue: '5113004', priority: 10 },
  { categoryCode: 'JPOPS', matchType: 'ITEMNUMBER', matchValue: '5113003', priority: 11 },
  { categoryCode: 'JPOPS', matchType: 'ITEMNUMBER', matchValue: '5113012', priority: 12 },
  { categoryCode: 'JPOPS', matchType: 'ITEMNUMBER', matchValue: '5113013', priority: 13 },
  { categoryCode: 'JPOPS', matchType: 'FAMILYGROUP', matchValue: 'JPops', priority: 14 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '5141004', priority: 20 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '5141002', priority: 21 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '5141003', priority: 22 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '5141005', priority: 23 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '5141008', priority: 24 },
  { categoryCode: 'JCLUB', matchType: 'ITEMNUMBER', matchValue: '9720047', priority: 25 },
  { categoryCode: 'JCLUB', matchType: 'FAMILYGROUP', matchValue: 'J.Club', priority: 26 },
  { categoryCode: 'JCOOL', matchType: 'ITEMNUMBER', matchValue: '5131001', priority: 30 },
  { categoryCode: 'JCOOL', matchType: 'ITEMNUMBER', matchValue: '5132001', priority: 31 },
  { categoryCode: 'JCOOL', matchType: 'ITEMNUMBER', matchValue: '5133001', priority: 32 },
  { categoryCode: 'JCOOL', matchType: 'ITEMNUMBER', matchValue: '5134001', priority: 33 },
  { categoryCode: 'JCOOL', matchType: 'ITEMNUMBER', matchValue: '5135001', priority: 34 },
  { categoryCode: 'JCOOL', matchType: 'FAMILYGROUP', matchValue: 'JCool Promo', priority: 35 },
  { categoryCode: 'JCOOL', matchType: 'FAMILYGROUP', matchValue: 'Topping JCool', priority: 36 },
  { categoryCode: 'PASTRY_PASTA', matchType: 'MAJORGROUP', matchValue: 'Pastries', priority: 40 },
  { categoryCode: 'PASTRY_PASTA', matchType: 'FAMILYGROUP', matchValue: 'Pasta', priority: 41 },
  { categoryCode: 'PASTRY_PASTA', matchType: 'FAMILYGROUP', matchValue: 'Pandesal', priority: 42 },
  { categoryCode: 'PASTRY_PASTA', matchType: 'FAMILYGROUP', matchValue: 'Turnover', priority: 43 },
  { categoryCode: 'PASTRY_PASTA', matchType: 'FAMILYGROUP', matchValue: 'Cookies', priority: 44 },
  { categoryCode: 'FOOD', matchType: 'MAJORGROUP', matchValue: 'Food', priority: 50 },
  { categoryCode: 'FOOD', matchType: 'FAMILYGROUP', matchValue: 'FOOD Promo', priority: 51 },
  { categoryCode: 'BREWBOX', matchType: 'MAJORGROUP', matchValue: 'Brew Box', priority: 60 },
  { categoryCode: 'BREWBOX', matchType: 'FAMILYGROUP', matchValue: 'Brew Box AddOns', priority: 61 },
  { categoryCode: 'BREWBOX', matchType: 'ITEMNUMBER', matchValue: '5221219', priority: 62 },
  { categoryCode: 'BREWBOX', matchType: 'ITEMNUMBER', matchValue: '5221220', priority: 63 },
  { categoryCode: 'BREWBOX', matchType: 'ITEMNUMBER', matchValue: '5221221', priority: 64 },
  { categoryCode: 'BREWBOX', matchType: 'ITEMNUMBER', matchValue: '5221225', priority: 65 },
  { categoryCode: 'BEVERAGE', matchType: 'MAJORGROUP', matchValue: 'Beverage', priority: 70 },
  { categoryCode: 'BEVERAGE', matchType: 'FAMILYGROUP', matchValue: 'Promo Drink', priority: 71 },
  { categoryCode: 'BEVERAGE', matchType: 'FAMILYGROUP', matchValue: 'Beverage Promo', priority: 72 },
  { categoryCode: 'BEVERAGE', matchType: 'FAMILYGROUP', matchValue: 'Topping Bev.', priority: 73 },
  { categoryCode: 'DONUT', matchType: 'MAJORGROUP', matchValue: 'Donut', priority: 80 },
  { categoryCode: 'DONUT', matchType: 'FAMILYGROUP', matchValue: 'Premium Donut', priority: 81 },
  { categoryCode: 'DONUT', matchType: 'FAMILYGROUP', matchValue: 'Donut Promo', priority: 82 },
  { categoryCode: 'DONUT', matchType: 'FAMILYGROUP', matchValue: 'Promotion', priority: 83 },
  { categoryCode: 'DONUT', matchType: 'FAMILYGROUP', matchValue: 'Package', priority: 84 },
];

let cachedCategoryMap: CategoryMapCache | null = null;

type DataSourceMode = 'aggregate' | 'hybrid' | 'raw';

interface CoverageWindow {
  minDate: string;
  maxDate: string;
}

interface AggCoverageCache {
  checkedAt: number;
  daily: CoverageWindow | null;
  hourly: CoverageWindow | null;
  foc: CoverageWindow | null;
}

interface DtsDetailsMeta {
  majorCol: string | null;
  familyCol: string | null;
  orderTypeCol: string | null;
  hasTransDatetime: boolean;
}

interface FocItemRow {
  locationName: string;
  orderTypeName: string;
  itemNumber: string;
  itemName: string;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

const FOC_MARKETING_ORDER_TYPES = [
  'FOC Mktg Photoshoot',
  'FOC Mktg Sampling',
  'FOC Mktg Package',
  'FOC Mktg Promotion',
] as const;

interface SalesTypeRow {
  locationName: string;
  itemNumber: string;
  itemName: string;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
  salesType: string;
}

interface SummaryRow {
  locationName: string;
  itemNumber: string;
  itemName: string;
  majorGroup: string;
  familyGroup: string;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

interface DailyTrendRow {
  businessDate: string;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

interface StoreTrendRow {
  locationName: string;
  activeDays: number;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

interface HourlyBucket {
  hour: number;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

interface QueryPlan {
  mode: DataSourceMode;
  aggFrom?: string;
  aggTo?: string;
  rawFrom?: string;
  rawTo?: string;
}

const STANDARD_SALES_TYPE_ORDER = ['NORMAL', 'DEL-FP', 'DEL-GRB', 'FOC'];

let cachedDtsMeta: DtsDetailsMeta | null = null;
let cachedCoverage: AggCoverageCache | null = null;

function formatDateOnly(value: unknown): string {
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value ?? '').trim();
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

function daysBetweenIso(from: string, to: string): number {
  const fromMs = new Date(`${from}T00:00:00Z`).getTime();
  const toMs = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((toMs - fromMs) / 86_400_000);
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function sortSalesTypes(types: string[]): string[] {
  return [...types].sort((a, b) => {
    const upperA = a.toUpperCase();
    const upperB = b.toUpperCase();
    const idxA = STANDARD_SALES_TYPE_ORDER.indexOf(upperA);
    const idxB = STANDARD_SALES_TYPE_ORDER.indexOf(upperB);

    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });
}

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
      cols.get('MAJORGROUP') ??
      cols.get('MAJORGROUPNAME') ??
      cols.get('MAJOR_GROUP') ??
      null;

    const familyCol =
      cols.get('FAMILYGROUP') ??
      cols.get('FAMILYGROUPNAME') ??
      cols.get('FAMILY_GROUP') ??
      null;

    const orderTypeCol =
      cols.get('ORDERTYPENAME') ??
      cols.get('ORDERTYPE') ??
      cols.get('ORDER_TYPE') ??
      null;

    cachedDtsMeta = {
      majorCol,
      familyCol,
      orderTypeCol,
      hasTransDatetime: cols.has('TRANSDATETIME'),
    };
    return cachedDtsMeta;
  } catch {
    return {
      majorCol: 'MAJORGROUP',
      familyCol: 'FAMILYGROUP',
      orderTypeCol: 'ORDERTYPENAME',
      hasTransDatetime: true,
    };
  }
}

async function getAggMenuItemCoverage(
  pool: sql.ConnectionPool
): Promise<{
  daily: CoverageWindow | null;
  hourly: CoverageWindow | null;
  foc: CoverageWindow | null;
}> {
  const now = Date.now();
  if (cachedCoverage && now - cachedCoverage.checkedAt < COVERAGE_CACHE_TTL_MS) {
    return {
      daily: cachedCoverage.daily,
      hourly: cachedCoverage.hourly,
      foc: cachedCoverage.foc,
    };
  }

  const probeTable = async (tableName: string): Promise<CoverageWindow | null> => {
    try {
      const res = await pool.request().query(`
        IF OBJECT_ID('dbo.${tableName}', 'U') IS NOT NULL
          SELECT MIN(businessdate) AS minDate, MAX(businessdate) AS maxDate
          FROM dbo.${tableName};
        ELSE
          SELECT CAST(NULL AS DATE) AS minDate, CAST(NULL AS DATE) AS maxDate;
      `);
      const row = res.recordset[0];
      if (!row?.minDate || !row?.maxDate) return null;
      return {
        minDate: formatDateOnly(row.minDate),
        maxDate: formatDateOnly(row.maxDate),
      };
    } catch {
      return null;
    }
  };

  const probeDailyFocSupport = async (
    dailyCoverage: CoverageWindow | null
  ): Promise<CoverageWindow | null> => {
    if (!dailyCoverage) return null;
    try {
      const res = await pool.request().query(`
        IF COL_LENGTH('dbo.agg_daily_menuitem', 'ordertypename') IS NOT NULL
          SELECT CASE WHEN EXISTS (
            SELECT 1 FROM dbo.agg_daily_menuitem WHERE ordertypename <> ''
          ) THEN 1 ELSE 0 END AS hasOrderTypes;
        ELSE
          SELECT 0 AS hasOrderTypes;
      `);
      return res.recordset[0]?.hasOrderTypes === 1 ? dailyCoverage : null;
    } catch {
      return null;
    }
  };

  const [daily, hourly] = await Promise.all([
    probeTable('agg_daily_menuitem'),
    probeTable('agg_hourly_menuitem'),
  ]);
  const foc = await probeDailyFocSupport(daily);

  cachedCoverage = { checkedAt: now, daily, hourly, foc };
  return { daily, hourly, foc };
}

function resolveQueryPlan(
  dateFrom: string,
  dateTo: string,
  coverage: CoverageWindow | null
): QueryPlan {
  if (coverage && dateFrom >= coverage.minDate && dateTo <= coverage.maxDate) {
    return { mode: 'aggregate', aggFrom: dateFrom, aggTo: dateTo };
  }

  if (
    coverage &&
    dateFrom >= coverage.minDate &&
    dateFrom <= coverage.maxDate &&
    dateTo > coverage.maxDate &&
    daysBetweenIso(coverage.maxDate, dateTo) <= MAX_HYBRID_TRAILING_DAYS
  ) {
    return {
      mode: 'hybrid',
      aggFrom: dateFrom,
      aggTo: coverage.maxDate,
      rawFrom: addDaysIso(coverage.maxDate, 1),
      rawTo: dateTo,
    };
  }

  return { mode: 'raw', rawFrom: dateFrom, rawTo: dateTo };
}

function checkRawAllStoresGuardrail(
  plan: QueryPlan,
  isAllStores: boolean,
  tableLabel: string,
  coverage: CoverageWindow | null
): string | null {
  if (!isAllStores || plan.mode !== 'raw' || !plan.rawFrom || !plan.rawTo) {
    return null;
  }
  const spanDays = daysBetweenIso(plan.rawFrom, plan.rawTo) + 1;
  if (spanDays <= MAX_RAW_ALL_STORES_DAYS) {
    return null;
  }

  const coverageHint = coverage
    ? `${tableLabel} currently covers ${coverage.minDate} to ${coverage.maxDate}. Backfill the requested dates using dbo.usp_Backfill_agg_daily_menuitem.`
    : `${tableLabel} is not populated yet. Run database/007_menu_item_aggregates.sql and dbo.usp_Backfill_agg_daily_menuitem to enable fast multi-month ALL STORES queries.`;

  return `ALL STORES raw query is limited to ${MAX_RAW_ALL_STORES_DAYS} days when pre-aggregated data is unavailable (requested ${spanDays} days). ${coverageHint}`;
}

function buildLocationFilter(
  request: sql.Request,
  isAllStores: boolean,
  trimmedLocation: string,
  allowedStores: string[] | undefined,
  columnExpr: string
): string {
  if (isAllStores) {
    return allowedStoresSql(request, allowedStores, columnExpr);
  }
  request.input('locationName', sql.VarChar(100), trimmedLocation);
  return `AND ${columnExpr} = @locationName`;
}

// ============================================================================
// QUERY HELPERS — SALES TYPE PIVOT
// ============================================================================

async function querySalesTypeFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<SalesTypeRow[]> {
  const { pool, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );
  const locSelect = isAllStores ? `'ALL' AS Locationname` : 'locationname AS Locationname';
  const locGroup = isAllStores ? '' : 'locationname,';

  const result = await request.query(`
    SELECT
      ${locSelect},
      itemnumber AS ITEMNUMBER,
      MAX(itemname) AS ITEMNAME,
      sales_type AS SalesType,
      SUM(qty) AS qty,
      SUM(gross_amount) AS AmtTotal,
      SUM(item_discount) AS itemDiscount,
      SUM(net_sales) AS netsales
    FROM dbo.agg_daily_menuitem
    WHERE businessdate BETWEEN @dateFrom AND @dateTo
      ${locWhere}
    GROUP BY
      ${locGroup}
      itemnumber,
      sales_type
    ORDER BY
      itemnumber ASC,
      sales_type ASC
  `);

  return result.recordset.map((row) => ({
    locationName: isAllStores ? 'ALL' : String(row.Locationname ?? trimmedLocation),
    itemNumber: String(row.ITEMNUMBER ?? '').trim(),
    itemName: String(row.ITEMNAME ?? '').trim(),
    qty: Number(row.qty ?? 0),
    grossAmount: Number(row.AmtTotal ?? 0),
    itemDiscount: Number(row.itemDiscount ?? 0),
    netSales: Number(row.netsales ?? 0),
    salesType: String(row.SalesType ?? '').trim() || 'UNSPECIFIED',
  }));
}

async function querySalesTypeFromRaw(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<SalesTypeRow[]> {
  const { pool, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );
  const locSelect = isAllStores ? `'ALL' AS Locationname` : 'Locationname';
  const locGroup = isAllStores ? '' : 'Locationname,';

  const result = await request.query(`
    SELECT
      ${locSelect},
      LTRIM(RTRIM(CAST(ITEMNUMBER AS VARCHAR(50)))) AS ITEMNUMBER,
      MAX(ITEMNAME) AS ITEMNAME,
      ISNULL(NULLIF(LTRIM(RTRIM(REVENUECENTERNAME)), ''), 'UNSPECIFIED') AS SalesType,
      SUM(LINECOUNT) AS qty,
      SUM(LINETOTAL) AS AmtTotal,
      ROUND(
        SUM(
          ISNULL(LessVAT, 0) +
          ISNULL(LessSC, 0) +
          ISNULL(LessPWD, 0) +
          ISNULL(lessEMP, 0) +
          ISNULL(lessNationalAth, 0)
        ),
        2
      ) AS itemDiscount,
      SUM(netsales) AS netsales
    FROM dbo.dts_details
    WHERE businessdate BETWEEN @dateFrom AND @dateTo
      AND TRANSACTIONTYPE = 'Item Sale'
      AND ITEMNUMBER NOT IN (9801, 9802, 9803)
      ${locWhere}
    GROUP BY
      ${locGroup}
      LTRIM(RTRIM(CAST(ITEMNUMBER AS VARCHAR(50)))),
      ISNULL(NULLIF(LTRIM(RTRIM(REVENUECENTERNAME)), ''), 'UNSPECIFIED')
    ORDER BY
      ITEMNUMBER ASC,
      SalesType ASC
  `);

  return result.recordset.map((row) => ({
    locationName: isAllStores ? 'ALL' : String(row.Locationname ?? trimmedLocation),
    itemNumber: String(row.ITEMNUMBER ?? '').trim(),
    itemName: String(row.ITEMNAME ?? '').trim(),
    qty: Number(row.qty ?? 0),
    grossAmount: Number(row.AmtTotal ?? 0),
    itemDiscount: Number(row.itemDiscount ?? 0),
    netSales: Number(row.netsales ?? 0),
    salesType: String(row.SalesType ?? '').trim() || 'UNSPECIFIED',
  }));
}

function mergeSalesTypeRows(lists: SalesTypeRow[][]): SalesTypeRow[] {
  const map = new Map<string, SalesTypeRow>();
  for (const list of lists) {
    for (const r of list) {
      const key = `${r.locationName}||${r.itemNumber}||${r.salesType}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...r });
      } else {
        if (!existing.itemName && r.itemName) existing.itemName = r.itemName;
        existing.qty += r.qty;
        existing.grossAmount += r.grossAmount;
        existing.itemDiscount += r.itemDiscount;
        existing.netSales += r.netSales;
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      a.itemNumber.localeCompare(b.itemNumber, undefined, { numeric: true }) ||
      a.salesType.localeCompare(b.salesType)
  );
}

// ============================================================================
// QUERY HELPERS — MENU ITEM SUMMARY + DAILY & PER-STORE TREND
// ============================================================================

async function querySummaryFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<{
  rows: SummaryRow[];
  dailyTrend: DailyTrendRow[];
  storeTrend: StoreTrendRow[];
}> {
  const { pool, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;

  const summaryReq = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);
  const trendReq = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const summaryLocWhere = buildLocationFilter(
    summaryReq,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );
  const trendLocWhere = buildLocationFilter(
    trendReq,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );

  const locSelect = isAllStores ? `'ALL' AS Locationname` : 'locationname AS Locationname';
  const locGroup = isAllStores ? '' : 'locationname,';

  const storeTrendPromise = isAllStores
    ? (() => {
        const storeReq = pool
          .request()
          .input('dateFrom', sql.Date, dateFrom)
          .input('dateTo', sql.Date, dateTo);
        const storeLocWhere = buildLocationFilter(
          storeReq,
          true,
          trimmedLocation,
          allowedStores,
          'locationname'
        );
        return storeReq.query(`
          SELECT
            locationname AS Locationname,
            COUNT(DISTINCT businessdate) AS activeDays,
            SUM(qty) AS qty,
            SUM(gross_amount) AS AmtTotal,
            SUM(item_discount) AS itemDiscount,
            SUM(net_sales) AS netsales
          FROM dbo.agg_daily_menuitem
          WHERE businessdate BETWEEN @dateFrom AND @dateTo
            ${storeLocWhere}
          GROUP BY locationname
          ORDER BY SUM(net_sales) DESC, locationname ASC
        `);
      })()
    : Promise.resolve(null);

  const [summaryRes, trendRes, storeRes] = await Promise.all([
    summaryReq.query(`
      SELECT
        ${locSelect},
        itemnumber AS ITEMNUMBER,
        MAX(itemname) AS ITEMNAME,
        MAX(majorgroup) AS MajorGroup,
        MAX(familygroup) AS FamilyGroup,
        SUM(qty) AS qty,
        SUM(gross_amount) AS AmtTotal,
        SUM(item_discount) AS itemDiscount,
        SUM(net_sales) AS netsales
      FROM dbo.agg_daily_menuitem
      WHERE businessdate BETWEEN @dateFrom AND @dateTo
        ${summaryLocWhere}
      GROUP BY
        ${locGroup}
        itemnumber
      ORDER BY itemnumber ASC
    `),
    trendReq.query(`
      SELECT
        businessdate,
        SUM(qty) AS qty,
        SUM(gross_amount) AS AmtTotal,
        SUM(item_discount) AS itemDiscount,
        SUM(net_sales) AS netsales
      FROM dbo.agg_daily_menuitem
      WHERE businessdate BETWEEN @dateFrom AND @dateTo
        ${trendLocWhere}
      GROUP BY businessdate
      ORDER BY businessdate ASC
    `),
    storeTrendPromise,
  ]);

  return {
    rows: summaryRes.recordset.map((r) => ({
      locationName: isAllStores ? 'ALL' : String(r.Locationname ?? trimmedLocation),
      itemNumber: String(r.ITEMNUMBER ?? '').trim(),
      itemName: String(r.ITEMNAME ?? '').trim(),
      majorGroup: String(r.MajorGroup ?? '').trim() || 'Uncategorized',
      familyGroup: String(r.FamilyGroup ?? '').trim() || 'Uncategorized',
      qty: Number(r.qty ?? 0),
      grossAmount: Number(r.AmtTotal ?? 0),
      itemDiscount: Number(r.itemDiscount ?? 0),
      netSales: Number(r.netsales ?? 0),
    })),
    dailyTrend: trendRes.recordset.map((r) => ({
      businessDate: formatDateOnly(r.businessdate),
      qty: Number(r.qty ?? 0),
      grossAmount: Number(r.AmtTotal ?? 0),
      itemDiscount: Number(r.itemDiscount ?? 0),
      netSales: Number(r.netsales ?? 0),
    })),
    storeTrend: (storeRes?.recordset ?? []).map((r) => ({
      locationName: String(r.Locationname ?? '').trim(),
      activeDays: Number(r.activeDays ?? 0),
      qty: Number(r.qty ?? 0),
      grossAmount: Number(r.AmtTotal ?? 0),
      itemDiscount: Number(r.itemDiscount ?? 0),
      netSales: Number(r.netsales ?? 0),
    })),
  };
}

/**
 * Optimized raw fallback on dbo.dts_details:
 * - Aggregates by ITEMNUMBER FIRST inside a CTE before joining dbo.dts_object
 *   (joining ~250 items instead of millions of raw rows).
 * - Derives BOTH dailyTrend and storeTrend from ONE single `(businessdate, locationname)` scan
 *   instead of firing 3 simultaneous raw scans against dbo.dts_details.
 */
async function querySummaryFromRaw(params: {
  pool: sql.ConnectionPool;
  meta: DtsDetailsMeta;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<{
  rows: SummaryRow[];
  dailyTrend: DailyTrendRow[];
  storeTrend: StoreTrendRow[];
}> {
  const { pool, meta, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;

  const hasDirectMajor = Boolean(meta.majorCol);
  const hasDirectFamily = Boolean(meta.familyCol);
  const needsObjectJoin = !hasDirectMajor || !hasDirectFamily;

  const summaryReq = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);
  const summaryLocWhere = buildLocationFilter(
    summaryReq,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'd.locationname'
  );

  const locSelect = isAllStores ? `'ALL' AS Locationname` : 'd.locationname AS Locationname';
  const locGroup = isAllStores ? '' : 'd.locationname,';
  const rawMajorSelect = hasDirectMajor
    ? `MAX(CAST(d.[${meta.majorCol}] AS VARCHAR(100))) AS MajorGroup`
    : `CAST(NULL AS VARCHAR(100)) AS MajorGroup`;
  const rawFamilySelect = hasDirectFamily
    ? `MAX(CAST(d.[${meta.familyCol}] AS VARCHAR(100))) AS FamilyGroup`
    : `CAST(NULL AS VARCHAR(100)) AS FamilyGroup`;

  const summarySql = needsObjectJoin
    ? `
      ;WITH RawItemAgg AS (
        SELECT
          ${locSelect},
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS ITEMNUMBER,
          MAX(d.ITEMNAME) AS ITEMNAME,
          ${rawMajorSelect},
          ${rawFamilySelect},
          SUM(d.LINECOUNT) AS qty,
          SUM(d.LINETOTAL) AS AmtTotal,
          ROUND(
            SUM(
              ISNULL(d.LessVAT, 0) +
              ISNULL(d.LessSC, 0) +
              ISNULL(d.LessPWD, 0) +
              ISNULL(d.lessEMP, 0) +
              ISNULL(d.lessNationalAth, 0)
            ),
            2
          ) AS itemDiscount,
          SUM(d.netsales) AS netsales
        FROM dbo.dts_details d
        WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
          ${summaryLocWhere}
        GROUP BY
          ${locGroup}
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50))))
      ),
      ObjLookup AS (
        SELECT
          LTRIM(RTRIM(CAST(itemnumber AS VARCHAR(50)))) AS itemnumber,
          MAX(majorgroup) AS majorgroup,
          MAX(familygroup) AS familygroup
        FROM dbo.dts_object
        GROUP BY LTRIM(RTRIM(CAST(itemnumber AS VARCHAR(50))))
      )
      SELECT
        a.Locationname,
        a.ITEMNUMBER,
        a.ITEMNAME,
        COALESCE(NULLIF(LTRIM(RTRIM(a.MajorGroup)), ''), NULLIF(LTRIM(RTRIM(o.majorgroup)), ''), 'Uncategorized') AS MajorGroup,
        COALESCE(NULLIF(LTRIM(RTRIM(a.FamilyGroup)), ''), NULLIF(LTRIM(RTRIM(o.familygroup)), ''), 'Uncategorized') AS FamilyGroup,
        a.qty,
        a.AmtTotal,
        a.itemDiscount,
        a.netsales
      FROM RawItemAgg a
      LEFT JOIN ObjLookup o ON o.itemnumber = a.ITEMNUMBER
      ORDER BY a.ITEMNUMBER ASC
    `
    : `
      SELECT
        ${locSelect},
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS ITEMNUMBER,
        MAX(d.ITEMNAME) AS ITEMNAME,
        COALESCE(NULLIF(LTRIM(RTRIM(MAX(CAST(d.[${meta.majorCol}] AS VARCHAR(100))))), ''), 'Uncategorized') AS MajorGroup,
        COALESCE(NULLIF(LTRIM(RTRIM(MAX(CAST(d.[${meta.familyCol}] AS VARCHAR(100))))), ''), 'Uncategorized') AS FamilyGroup,
        SUM(d.LINECOUNT) AS qty,
        SUM(d.LINETOTAL) AS AmtTotal,
        ROUND(
          SUM(
            ISNULL(d.LessVAT, 0) +
            ISNULL(d.LessSC, 0) +
            ISNULL(d.LessPWD, 0) +
            ISNULL(d.lessEMP, 0) +
            ISNULL(d.lessNationalAth, 0)
          ),
          2
        ) AS itemDiscount,
        SUM(d.netsales) AS netsales
      FROM dbo.dts_details d
      WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
        AND d.TRANSACTIONTYPE = 'Item Sale'
        AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
        ${summaryLocWhere}
      GROUP BY
        ${locGroup}
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50))))
      ORDER BY ITEMNUMBER ASC
    `;

  const trendReq = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);
  const trendLocWhere = buildLocationFilter(
    trendReq,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );

  // Single pass grouped by (businessdate, locationname) powers BOTH dailyTrend and storeTrend
  const trendSql = isAllStores
    ? `
      SELECT
        businessdate,
        locationname AS Locationname,
        SUM(LINECOUNT) AS qty,
        SUM(LINETOTAL) AS AmtTotal,
        ROUND(
          SUM(
            ISNULL(LessVAT, 0) +
            ISNULL(LessSC, 0) +
            ISNULL(LessPWD, 0) +
            ISNULL(lessEMP, 0) +
            ISNULL(lessNationalAth, 0)
          ),
          2
        ) AS itemDiscount,
        SUM(netsales) AS netsales
      FROM dbo.dts_details
      WHERE businessdate BETWEEN @dateFrom AND @dateTo
        AND TRANSACTIONTYPE = 'Item Sale'
        AND ITEMNUMBER NOT IN (9801, 9802, 9803)
        ${trendLocWhere}
      GROUP BY businessdate, locationname
      ORDER BY businessdate ASC
    `
    : `
      SELECT
        businessdate,
        SUM(LINECOUNT) AS qty,
        SUM(LINETOTAL) AS AmtTotal,
        ROUND(
          SUM(
            ISNULL(LessVAT, 0) +
            ISNULL(LessSC, 0) +
            ISNULL(LessPWD, 0) +
            ISNULL(lessEMP, 0) +
            ISNULL(lessNationalAth, 0)
          ),
          2
        ) AS itemDiscount,
        SUM(netsales) AS netsales
      FROM dbo.dts_details
      WHERE businessdate BETWEEN @dateFrom AND @dateTo
        AND TRANSACTIONTYPE = 'Item Sale'
        AND ITEMNUMBER NOT IN (9801, 9802, 9803)
        ${trendLocWhere}
      GROUP BY businessdate
      ORDER BY businessdate ASC
    `;

  // Run sequentially when ALL STORES raw fallback is hit to avoid parallel I/O thrash on 200M rows
  let summaryRes: sql.IResult<Record<string, unknown>>;
  let trendRes: sql.IResult<Record<string, unknown>>;
  if (isAllStores) {
    summaryRes = await summaryReq.query(summarySql);
    trendRes = await trendReq.query(trendSql);
  } else {
    [summaryRes, trendRes] = await Promise.all([
      summaryReq.query(summarySql),
      trendReq.query(trendSql),
    ]);
  }

  const rows: SummaryRow[] = summaryRes.recordset.map((r) => ({
    locationName: isAllStores ? 'ALL' : String(r.Locationname ?? trimmedLocation),
    itemNumber: String(r.ITEMNUMBER ?? '').trim(),
    itemName: String(r.ITEMNAME ?? '').trim(),
    majorGroup: String(r.MajorGroup ?? '').trim() || 'Uncategorized',
    familyGroup: String(r.FamilyGroup ?? '').trim() || 'Uncategorized',
    qty: Number(r.qty ?? 0),
    grossAmount: Number(r.AmtTotal ?? 0),
    itemDiscount: Number(r.itemDiscount ?? 0),
    netSales: Number(r.netsales ?? 0),
  }));

  if (!isAllStores) {
    return {
      rows,
      dailyTrend: trendRes.recordset.map((r) => ({
        businessDate: formatDateOnly(r.businessdate),
        qty: Number(r.qty ?? 0),
        grossAmount: Number(r.AmtTotal ?? 0),
        itemDiscount: Number(r.itemDiscount ?? 0),
        netSales: Number(r.netsales ?? 0),
      })),
      storeTrend: [],
    };
  }

  const dailyMap = new Map<string, DailyTrendRow>();
  const storeMap = new Map<
    string,
    { dates: Set<string>; qty: number; grossAmount: number; itemDiscount: number; netSales: number }
  >();

  for (const r of trendRes.recordset) {
    const businessDate = formatDateOnly(r.businessdate);
    const locationName = String(r.Locationname ?? '').trim();
    const qty = Number(r.qty ?? 0);
    const grossAmount = Number(r.AmtTotal ?? 0);
    const itemDiscount = Number(r.itemDiscount ?? 0);
    const netSales = Number(r.netsales ?? 0);

    const dEntry = dailyMap.get(businessDate) ?? {
      businessDate,
      qty: 0,
      grossAmount: 0,
      itemDiscount: 0,
      netSales: 0,
    };
    dEntry.qty += qty;
    dEntry.grossAmount += grossAmount;
    dEntry.itemDiscount += itemDiscount;
    dEntry.netSales += netSales;
    dailyMap.set(businessDate, dEntry);

    if (locationName) {
      const sEntry = storeMap.get(locationName) ?? {
        dates: new Set<string>(),
        qty: 0,
        grossAmount: 0,
        itemDiscount: 0,
        netSales: 0,
      };
      sEntry.dates.add(businessDate);
      sEntry.qty += qty;
      sEntry.grossAmount += grossAmount;
      sEntry.itemDiscount += itemDiscount;
      sEntry.netSales += netSales;
      storeMap.set(locationName, sEntry);
    }
  }

  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) =>
    a.businessDate.localeCompare(b.businessDate)
  );
  const storeTrend: StoreTrendRow[] = Array.from(storeMap.entries())
    .map(([locationName, s]) => ({
      locationName,
      activeDays: s.dates.size,
      qty: s.qty,
      grossAmount: s.grossAmount,
      itemDiscount: s.itemDiscount,
      netSales: s.netSales,
    }))
    .sort((a, b) => b.netSales - a.netSales || a.locationName.localeCompare(b.locationName));

  return { rows, dailyTrend, storeTrend };
}

function mergeSummaryParts(
  parts: Array<{ rows: SummaryRow[]; dailyTrend: DailyTrendRow[]; storeTrend: StoreTrendRow[] }>
): { rows: SummaryRow[]; dailyTrend: DailyTrendRow[]; storeTrend: StoreTrendRow[] } {
  const rowMap = new Map<string, SummaryRow>();
  const dailyMap = new Map<string, DailyTrendRow>();
  const storeMap = new Map<string, StoreTrendRow>();

  for (const part of parts) {
    for (const r of part.rows) {
      const key = `${r.locationName}||${r.itemNumber}`;
      const existing = rowMap.get(key);
      if (!existing) {
        rowMap.set(key, { ...r });
      } else {
        if (!existing.itemName && r.itemName) existing.itemName = r.itemName;
        if (existing.majorGroup === 'Uncategorized' && r.majorGroup !== 'Uncategorized') {
          existing.majorGroup = r.majorGroup;
        }
        if (existing.familyGroup === 'Uncategorized' && r.familyGroup !== 'Uncategorized') {
          existing.familyGroup = r.familyGroup;
        }
        existing.qty += r.qty;
        existing.grossAmount += r.grossAmount;
        existing.itemDiscount += r.itemDiscount;
        existing.netSales += r.netSales;
      }
    }

    for (const d of part.dailyTrend) {
      const existing = dailyMap.get(d.businessDate);
      if (!existing) {
        dailyMap.set(d.businessDate, { ...d });
      } else {
        existing.qty += d.qty;
        existing.grossAmount += d.grossAmount;
        existing.itemDiscount += d.itemDiscount;
        existing.netSales += d.netSales;
      }
    }

    for (const s of part.storeTrend) {
      const existing = storeMap.get(s.locationName);
      if (!existing) {
        storeMap.set(s.locationName, { ...s });
      } else {
        existing.activeDays += s.activeDays;
        existing.qty += s.qty;
        existing.grossAmount += s.grossAmount;
        existing.itemDiscount += s.itemDiscount;
        existing.netSales += s.netSales;
      }
    }
  }

  return {
    rows: Array.from(rowMap.values()).sort((a, b) =>
      a.itemNumber.localeCompare(b.itemNumber, undefined, { numeric: true })
    ),
    dailyTrend: Array.from(dailyMap.values()).sort((a, b) =>
      a.businessDate.localeCompare(b.businessDate)
    ),
    storeTrend: Array.from(storeMap.values()).sort(
      (a, b) => b.netSales - a.netSales || a.locationName.localeCompare(b.locationName)
    ),
  };
}

async function getSalesTargetCategoryConfig(
  pool: sql.ConnectionPool
): Promise<{ categories: SalesTargetCategoryDef[]; rules: SalesTargetCategoryRule[] }> {
  const now = Date.now();
  if (cachedCategoryMap && now - cachedCategoryMap.checkedAt < CATEGORY_MAP_CACHE_TTL_MS) {
    return { categories: cachedCategoryMap.categories, rules: cachedCategoryMap.rules };
  }

  try {
    const [catRes, ruleRes] = await Promise.all([
      pool.request().query(`
        IF OBJECT_ID('dbo.tbl_sales_target_category', 'U') IS NOT NULL
          SELECT CategoryCode, CategoryName, SortOrder
          FROM dbo.tbl_sales_target_category
          WHERE IsActive = 1
          ORDER BY SortOrder ASC, CategoryName ASC;
        ELSE
          SELECT CAST(NULL AS VARCHAR(30)) AS CategoryCode WHERE 1 = 0;
      `),
      pool.request().query(`
        IF OBJECT_ID('dbo.tbl_sales_target_category_map', 'U') IS NOT NULL
          SELECT CategoryCode, MatchType, MatchValue, Priority
          FROM dbo.tbl_sales_target_category_map
          WHERE IsActive = 1
          ORDER BY Priority ASC, MapID ASC;
        ELSE
          SELECT CAST(NULL AS VARCHAR(30)) AS CategoryCode WHERE 1 = 0;
      `),
    ]);

    const categories: SalesTargetCategoryDef[] =
      catRes.recordset.length > 0
        ? catRes.recordset.map((r) => ({
            categoryCode: String(r.CategoryCode ?? '').trim().toUpperCase(),
            categoryName: String(r.CategoryName ?? '').trim(),
            sortOrder: Number(r.SortOrder ?? 99),
          }))
        : DEFAULT_SALES_TARGET_CATEGORIES;

    const rules: SalesTargetCategoryRule[] =
      ruleRes.recordset.length > 0
        ? ruleRes.recordset.map((r) => ({
            categoryCode: String(r.CategoryCode ?? '').trim().toUpperCase(),
            matchType: String(r.MatchType ?? '').trim().toUpperCase() as SalesTargetCategoryRule['matchType'],
            matchValue: String(r.MatchValue ?? '').trim(),
            priority: Number(r.Priority ?? 100),
          }))
        : DEFAULT_SALES_TARGET_RULES;

    cachedCategoryMap = { checkedAt: now, categories, rules };
    return { categories, rules };
  } catch {
    cachedCategoryMap = {
      checkedAt: now,
      categories: DEFAULT_SALES_TARGET_CATEGORIES,
      rules: DEFAULT_SALES_TARGET_RULES,
    };
    return {
      categories: DEFAULT_SALES_TARGET_CATEGORIES,
      rules: DEFAULT_SALES_TARGET_RULES,
    };
  }
}

function resolveSalesTargetCategory(
  itemNumber: string,
  itemName: string,
  majorGroup: string,
  familyGroup: string,
  rules: SalesTargetCategoryRule[]
): string {
  const num = itemNumber.trim().toLowerCase();
  const name = itemName.trim().toLowerCase();
  const mg = majorGroup.trim().toLowerCase();
  const fg = familyGroup.trim().toLowerCase();

  for (const rule of rules) {
    const target = rule.matchValue.trim().toLowerCase();
    if (!target) continue;
    if (rule.matchType === 'ITEMNUMBER' && num === target) {
      return rule.categoryCode;
    }
    if (rule.matchType === 'FAMILYGROUP' && fg === target) {
      return rule.categoryCode;
    }
    if (rule.matchType === 'MAJORGROUP' && mg === target) {
      return rule.categoryCode;
    }
    if (rule.matchType === 'ITEMNAME_LIKE') {
      const needle = target.replace(/%/g, '');
      if (needle && name.includes(needle)) {
        return rule.categoryCode;
      }
    }
  }
  return 'OTHER';
}

// ============================================================================
// QUERY HELPERS — HOURLY SOLD TREND & PERFORMANCE
// ============================================================================

interface RawHourlyGroupRow {
  hour: number;
  itemNumber: string;
  itemName: string;
  majorGroup: string;
  familyGroup: string;
  qty: number;
  grossAmount: number;
  itemDiscount: number;
  netSales: number;
}

async function queryHourlyFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<RawHourlyGroupRow[]> {
  const { pool, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);
  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );

  const res = await request.query(`
    SELECT
      hour_of_day AS hourOfDay,
      itemnumber AS itemNumber,
      MAX(itemname) AS itemName,
      MAX(majorgroup) AS majorGroup,
      MAX(familygroup) AS familyGroup,
      SUM(qty) AS qty,
      SUM(gross_amount) AS AmtTotal,
      SUM(item_discount) AS itemDiscount,
      SUM(net_sales) AS netsales
    FROM dbo.agg_hourly_menuitem
    WHERE businessdate BETWEEN @dateFrom AND @dateTo
      ${locWhere}
    GROUP BY hour_of_day, itemnumber
    ORDER BY hour_of_day ASC
  `);

  return res.recordset
    .map((r) => ({
      hour: Number(r.hourOfDay),
      itemNumber: String(r.itemNumber ?? '').trim(),
      itemName: String(r.itemName ?? '').trim(),
      majorGroup: String(r.majorGroup ?? '').trim() || 'Uncategorized',
      familyGroup: String(r.familyGroup ?? '').trim() || 'Uncategorized',
      qty: Number(r.qty ?? 0),
      grossAmount: Number(r.AmtTotal ?? 0),
      itemDiscount: Number(r.itemDiscount ?? 0),
      netSales: Number(r.netsales ?? 0),
    }))
    .filter((r) => Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23);
}

async function queryHourlyFromRaw(params: {
  pool: sql.ConnectionPool;
  meta: DtsDetailsMeta;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
}): Promise<RawHourlyGroupRow[]> {
  const { pool, meta, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);
  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'd.locationname'
  );

  const hasDirectMajor = Boolean(meta.majorCol);
  const hasDirectFamily = Boolean(meta.familyCol);
  const needsObjectJoin = !hasDirectMajor || !hasDirectFamily;
  const rawMajorExpr = hasDirectMajor
    ? `MAX(CAST(d.[${meta.majorCol}] AS VARCHAR(100)))`
    : `CAST(NULL AS VARCHAR(100))`;
  const rawFamilyExpr = hasDirectFamily
    ? `MAX(CAST(d.[${meta.familyCol}] AS VARCHAR(100)))`
    : `CAST(NULL AS VARCHAR(100))`;

  const querySql = needsObjectJoin
    ? `
      ;WITH RawHourItem AS (
        SELECT
          DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
          MAX(d.ITEMNAME) AS itemName,
          ${rawMajorExpr} AS majorGroup,
          ${rawFamilyExpr} AS familyGroup,
          SUM(d.LINECOUNT) AS qty,
          SUM(d.LINETOTAL) AS AmtTotal,
          ROUND(
            SUM(
              ISNULL(d.LessVAT, 0) +
              ISNULL(d.LessSC, 0) +
              ISNULL(d.LessPWD, 0) +
              ISNULL(d.lessEMP, 0) +
              ISNULL(d.lessNationalAth, 0)
            ),
            2
          ) AS itemDiscount,
          SUM(d.netsales) AS netsales
        FROM dbo.dts_details d
        WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
          AND d.TRANSDATETIME IS NOT NULL
          ${locWhere}
        GROUP BY
          DATEPART(HOUR, d.TRANSDATETIME),
          LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50))))
      ),
      ObjLookup AS (
        SELECT
          LTRIM(RTRIM(CAST(itemnumber AS VARCHAR(50)))) AS itemnumber,
          MAX(majorgroup) AS majorgroup,
          MAX(familygroup) AS familygroup
        FROM dbo.dts_object
        GROUP BY LTRIM(RTRIM(CAST(itemnumber AS VARCHAR(50))))
      )
      SELECT
        r.hourOfDay,
        r.itemNumber,
        r.itemName,
        COALESCE(NULLIF(LTRIM(RTRIM(r.majorGroup)), ''), NULLIF(LTRIM(RTRIM(o.majorgroup)), ''), 'Uncategorized') AS majorGroup,
        COALESCE(NULLIF(LTRIM(RTRIM(r.familyGroup)), ''), NULLIF(LTRIM(RTRIM(o.familygroup)), ''), 'Uncategorized') AS familyGroup,
        r.qty,
        r.AmtTotal,
        r.itemDiscount,
        r.netsales
      FROM RawHourItem r
      LEFT JOIN ObjLookup o ON o.itemnumber = r.itemNumber
      ORDER BY r.hourOfDay ASC
    `
    : `
      SELECT
        DATEPART(HOUR, d.TRANSDATETIME) AS hourOfDay,
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemNumber,
        MAX(d.ITEMNAME) AS itemName,
        COALESCE(NULLIF(LTRIM(RTRIM(MAX(CAST(d.[${meta.majorCol}] AS VARCHAR(100))))), ''), 'Uncategorized') AS majorGroup,
        COALESCE(NULLIF(LTRIM(RTRIM(MAX(CAST(d.[${meta.familyCol}] AS VARCHAR(100))))), ''), 'Uncategorized') AS familyGroup,
        SUM(d.LINECOUNT) AS qty,
        SUM(d.LINETOTAL) AS AmtTotal,
        ROUND(
          SUM(
            ISNULL(d.LessVAT, 0) +
            ISNULL(d.LessSC, 0) +
            ISNULL(d.LessPWD, 0) +
            ISNULL(d.lessEMP, 0) +
            ISNULL(d.lessNationalAth, 0)
          ),
          2
        ) AS itemDiscount,
        SUM(d.netsales) AS netsales
      FROM dbo.dts_details d
      WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
        AND d.TRANSACTIONTYPE = 'Item Sale'
        AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
        AND d.TRANSDATETIME IS NOT NULL
        ${locWhere}
      GROUP BY
        DATEPART(HOUR, d.TRANSDATETIME),
        LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50))))
      ORDER BY hourOfDay ASC
    `;

  const res = await request.query(querySql);
  return res.recordset
    .map((r) => ({
      hour: Number(r.hourOfDay),
      itemNumber: String(r.itemNumber ?? '').trim(),
      itemName: String(r.itemName ?? '').trim(),
      majorGroup: String(r.majorGroup ?? '').trim() || 'Uncategorized',
      familyGroup: String(r.familyGroup ?? '').trim() || 'Uncategorized',
      qty: Number(r.qty ?? 0),
      grossAmount: Number(r.AmtTotal ?? 0),
      itemDiscount: Number(r.itemDiscount ?? 0),
      netSales: Number(r.netsales ?? 0),
    }))
    .filter((r) => Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23);
}

interface CategoryHourlySeries {
  categoryCode: string;
  categoryName: string;
  totalNetSales: number;
  totalQty: number;
  totalGrossAmount: number;
  sharePct: number;
  peakHour: number | null;
  hourly: HourlyBucket[];
}

function createEmpty24Hours(): HourlyBucket[] {
  return Array.from({ length: 24 }, (_, hour): HourlyBucket => ({
    hour,
    qty: 0,
    grossAmount: 0,
    itemDiscount: 0,
    netSales: 0,
  }));
}

function buildHourlyResponsePayload(
  rawRows: RawHourlyGroupRow[],
  categoryDefs: SalesTargetCategoryDef[],
  categoryRules: SalesTargetCategoryRule[]
): {
  hourly: HourlyBucket[];
  byMajorGroup: Record<string, HourlyBucket[]>;
  categories: CategoryHourlySeries[];
} {
  const combined = createEmpty24Hours();
  const groupMap = new Map<string, HourlyBucket[]>();
  const categoryBucketsMap = new Map<string, HourlyBucket[]>();

  for (const def of categoryDefs) {
    categoryBucketsMap.set(def.categoryCode, createEmpty24Hours());
  }

  let grandNetSales = 0;

  for (const r of rawRows) {
    grandNetSales += r.netSales;

    const c = combined[r.hour];
    if (c) {
      c.qty += r.qty;
      c.grossAmount += r.grossAmount;
      c.itemDiscount += r.itemDiscount;
      c.netSales += r.netSales;
    }

    let grpArr = groupMap.get(r.majorGroup);
    if (!grpArr) {
      grpArr = createEmpty24Hours();
      groupMap.set(r.majorGroup, grpArr);
    }
    const g = grpArr[r.hour];
    if (g) {
      g.qty += r.qty;
      g.grossAmount += r.grossAmount;
      g.itemDiscount += r.itemDiscount;
      g.netSales += r.netSales;
    }

    const catCode = resolveSalesTargetCategory(
      r.itemNumber,
      r.itemName,
      r.majorGroup,
      r.familyGroup,
      categoryRules
    );
    let catArr = categoryBucketsMap.get(catCode);
    if (!catArr) {
      catArr = createEmpty24Hours();
      categoryBucketsMap.set(catCode, catArr);
    }
    const catSlot = catArr[r.hour];
    if (catSlot) {
      catSlot.qty += r.qty;
      catSlot.grossAmount += r.grossAmount;
      catSlot.itemDiscount += r.itemDiscount;
      catSlot.netSales += r.netSales;
    }
  }

  const byMajorGroup: Record<string, HourlyBucket[]> = {};
  for (const [mg, arr] of groupMap.entries()) {
    byMajorGroup[mg] = arr;
  }

  const defLookup = new Map(categoryDefs.map((d) => [d.categoryCode, d]));
  const orderedCodes = [
    ...categoryDefs.map((d) => d.categoryCode),
    ...Array.from(categoryBucketsMap.keys()).filter((code) => !defLookup.has(code)),
  ];

  const categories: CategoryHourlySeries[] = [];
  for (const code of orderedCodes) {
    const arr = categoryBucketsMap.get(code);
    if (!arr) continue;

    let totalNetSales = 0;
    let totalQty = 0;
    let totalGrossAmount = 0;
    let peakHour: number | null = null;
    let peakNet = 0;

    for (const slot of arr) {
      totalNetSales += slot.netSales;
      totalQty += slot.qty;
      totalGrossAmount += slot.grossAmount;
      if (slot.netSales > peakNet) {
        peakNet = slot.netSales;
        peakHour = slot.hour;
      }
    }

    // Hide OTHER when it has zero sales; always keep the 8 canonical Sales Target categories
    if (code === 'OTHER' && Math.abs(totalNetSales) < 0.005 && Math.abs(totalQty) < 0.005) {
      continue;
    }

    const def = defLookup.get(code);
    categories.push({
      categoryCode: code,
      categoryName: def?.categoryName ?? (code === 'OTHER' ? 'OTHER' : code),
      totalNetSales,
      totalQty,
      totalGrossAmount,
      sharePct: grandNetSales > 0 ? (totalNetSales / grandNetSales) * 100 : 0,
      peakHour,
      hourly: arr,
    });
  }

  return { hourly: combined, byMajorGroup, categories };
}

// ============================================================================
// ROUTES
// ============================================================================

/**
 * GET /api/reports/menu-item/stores
 * Returns all active physical store locations scoped by user RBAC
 */
menuItemRouter.get('/stores', listScopedStoresHandler);

/**
 * POST /api/reports/menu-item/by-sales-type
 * Queries Menu Item by Sales Type using dbo.agg_daily_menuitem (or hybrid / optimized raw fallback)
 */
menuItemRouter.post('/by-sales-type', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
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

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(fromStr, toStr, coverage.daily);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      isAllStores,
      'dbo.agg_daily_menuitem',
      coverage.daily
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    let rows: SalesTypeRow[];
    if (plan.mode === 'aggregate') {
      rows = await querySalesTypeFromAgg({
        pool,
        dateFrom: plan.aggFrom!,
        dateTo: plan.aggTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
      });
    } else if (plan.mode === 'hybrid') {
      const [aggRows, rawRows] = await Promise.all([
        querySalesTypeFromAgg({
          pool,
          dateFrom: plan.aggFrom!,
          dateTo: plan.aggTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
        }),
        querySalesTypeFromRaw({
          pool,
          dateFrom: plan.rawFrom!,
          dateTo: plan.rawTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
        }),
      ]);
      rows = mergeSalesTypeRows([aggRows, rawRows]);
    } else {
      rows = await querySalesTypeFromRaw({
        pool,
        dateFrom: plan.rawFrom!,
        dateTo: plan.rawTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
      });
    }

    const salesTypeSet = new Set<string>();
    const totals = rows.reduce(
      (acc, r) => {
        salesTypeSet.add(r.salesType);
        acc.qty += r.qty;
        acc.grossAmount += r.grossAmount;
        acc.itemDiscount += r.itemDiscount;
        acc.netSales += r.netSales;
        return acc;
      },
      { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 }
    );

    const salesTypes = sortSalesTypes(Array.from(salesTypeSet));

    res.json({
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom: fromStr,
        dateTo: toStr,
      },
      dataSource: plan.mode,
      aggregateCoverage: coverage.daily,
      salesTypes,
      rows,
      totals,
    });
  } catch (error) {
    console.error('Error fetching Menu Item by Sales Type:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item by Sales Type: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/menu-item/summary
 * Queries Menu Item Summary + Daily Sales Trend (+ Per-Store Trend when ALL stores selected)
 * using dbo.agg_daily_menuitem with hybrid / optimized raw fallback.
 */
menuItemRouter.post('/summary', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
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

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(fromStr, toStr, coverage.daily);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      isAllStores,
      'dbo.agg_daily_menuitem',
      coverage.daily
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    let resultData: {
      rows: SummaryRow[];
      dailyTrend: DailyTrendRow[];
      storeTrend: StoreTrendRow[];
    };

    if (plan.mode === 'aggregate') {
      resultData = await querySummaryFromAgg({
        pool,
        dateFrom: plan.aggFrom!,
        dateTo: plan.aggTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
      });
    } else if (plan.mode === 'hybrid') {
      const meta = await resolveDtsDetailsMeta(pool);
      const [aggPart, rawPart] = await Promise.all([
        querySummaryFromAgg({
          pool,
          dateFrom: plan.aggFrom!,
          dateTo: plan.aggTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
        }),
        querySummaryFromRaw({
          pool,
          meta,
          dateFrom: plan.rawFrom!,
          dateTo: plan.rawTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
        }),
      ]);
      resultData = mergeSummaryParts([aggPart, rawPart]);
    } else {
      const meta = await resolveDtsDetailsMeta(pool);
      resultData = await querySummaryFromRaw({
        pool,
        meta,
        dateFrom: plan.rawFrom!,
        dateTo: plan.rawTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
      });
    }

    const majorGroupSet = new Set<string>();
    const familyGroupSet = new Set<string>();
    const totals = resultData.rows.reduce(
      (acc, r) => {
        majorGroupSet.add(r.majorGroup);
        familyGroupSet.add(r.familyGroup);
        acc.qty += r.qty;
        acc.grossAmount += r.grossAmount;
        acc.itemDiscount += r.itemDiscount;
        acc.netSales += r.netSales;
        return acc;
      },
      { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 }
    );

    const majorGroups = Array.from(majorGroupSet).sort((a, b) => a.localeCompare(b));
    const familyGroups = Array.from(familyGroupSet).sort((a, b) => a.localeCompare(b));

    res.json({
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom: fromStr,
        dateTo: toStr,
      },
      dataSource: plan.mode,
      aggregateCoverage: coverage.daily,
      majorGroups,
      familyGroups,
      rows: resultData.rows,
      dailyTrend: resultData.dailyTrend,
      storeTrend: resultData.storeTrend,
      totals,
    });
  } catch (error) {
    console.error('Error fetching Menu Item Summary:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item Summary: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/menu-item/hourly
 * Hourly Sold Trend & Performance (00..23 derived from TRANSDATETIME)
 * powered by dbo.agg_hourly_menuitem with hybrid / optimized raw fallback.
 */
menuItemRouter.post('/hourly', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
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

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(fromStr, toStr, coverage.hourly);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      isAllStores,
      'dbo.agg_hourly_menuitem',
      coverage.hourly
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    let rawGroupRows: RawHourlyGroupRow[];

    if (plan.mode === 'aggregate') {
      rawGroupRows = await queryHourlyFromAgg({
        pool,
        dateFrom: plan.aggFrom!,
        dateTo: plan.aggTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
      });
    } else {
      const meta = await resolveDtsDetailsMeta(pool);
      if (!meta.hasTransDatetime && plan.mode === 'raw') {
        res.json({
          supported: false,
          reason: 'Transaction timestamp (TRANSDATETIME) is not available in dbo.dts_details.',
          filters: {
            locationName: isAllStores ? 'ALL' : trimmedLocation,
            dateFrom: fromStr,
            dateTo: toStr,
          },
          dataSource: plan.mode,
          aggregateCoverage: coverage.hourly,
          hourly: [],
          byMajorGroup: {},
        });
        return;
      }

      if (plan.mode === 'hybrid') {
        const [aggRows, rawRows] = await Promise.all([
          queryHourlyFromAgg({
            pool,
            dateFrom: plan.aggFrom!,
            dateTo: plan.aggTo!,
            isAllStores,
            trimmedLocation,
            allowedStores: req.allowedStoreNames,
          }),
          meta.hasTransDatetime
            ? queryHourlyFromRaw({
                pool,
                meta,
                dateFrom: plan.rawFrom!,
                dateTo: plan.rawTo!,
                isAllStores,
                trimmedLocation,
                allowedStores: req.allowedStoreNames,
              })
            : Promise.resolve([]),
        ]);
        rawGroupRows = [...aggRows, ...rawRows];
      } else {
        rawGroupRows = await queryHourlyFromRaw({
          pool,
          meta,
          dateFrom: plan.rawFrom!,
          dateTo: plan.rawTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
        });
      }
    }

    const [categoryConfig] = await Promise.all([getSalesTargetCategoryConfig(pool)]);
    const { hourly, byMajorGroup, categories } = buildHourlyResponsePayload(
      rawGroupRows,
      categoryConfig.categories,
      categoryConfig.rules
    );

    res.json({
      supported: true,
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom: fromStr,
        dateTo: toStr,
      },
      dataSource: plan.mode,
      aggregateCoverage: coverage.hourly,
      hourly,
      byMajorGroup,
      categories,
    });
  } catch (error) {
    console.error('Error fetching Menu Item Hourly Trend:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item Hourly Trend: ${(error as Error).message}`,
    });
  }
});


// ============================================================================
// QUERY HELPERS & ROUTE — MENU ITEM BY FOC (REVENUECENTER = 'FOC')
// ============================================================================

function parseFocOrderTypes(raw: unknown): string[] {
  const allowedLower = new Map<string, string>(
    FOC_MARKETING_ORDER_TYPES.map((t) => [t.toLowerCase(), t])
  );
  if (!Array.isArray(raw) || raw.length === 0) {
    return [...FOC_MARKETING_ORDER_TYPES];
  }
  const picked: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const canonical = allowedLower.get(String(item ?? '').trim().toLowerCase());
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      picked.push(canonical);
    }
  }
  return picked.length > 0 ? picked : [...FOC_MARKETING_ORDER_TYPES];
}

function bindOrderTypeInClause(
  request: sql.Request,
  orderTypes: string[],
  columnExpr: string
): string {
  const params = orderTypes.map((ot, idx) => {
    const pName = `orderType${idx}`;
    request.input(pName, sql.VarChar(100), ot);
    return `@${pName}`;
  });
  return `AND ${columnExpr} IN (${params.join(', ')})`;
}

async function queryFocFromAgg(params: {
  pool: sql.ConnectionPool;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
  orderTypes: string[];
}): Promise<FocItemRow[]> {
  const { pool, dateFrom, dateTo, isAllStores, trimmedLocation, allowedStores, orderTypes } = params;
  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'locationname'
  );
  const otWhere = bindOrderTypeInClause(request, orderTypes, 'ordertypename');

  const res = await request.query(`
    SELECT
      locationname AS Locationname,
      ordertypename AS OrderTypeName,
      itemnumber AS ITEMNUMBER,
      MAX(itemname) AS ITEMNAME,
      SUM(qty) AS qty,
      SUM(gross_amount) AS AmtTotal,
      SUM(item_discount) AS itemDiscount,
      SUM(net_sales) AS netsales
    FROM dbo.agg_daily_menuitem
    WHERE businessdate BETWEEN @dateFrom AND @dateTo
      AND sales_type = 'FOC WASTE'
      ${locWhere}
      ${otWhere}
    GROUP BY
      locationname,
      ordertypename,
      itemnumber
    ORDER BY
      locationname ASC,
      ordertypename ASC,
      itemnumber ASC
  `);

  return res.recordset.map((r) => ({
    locationName: String(r.Locationname ?? '').trim(),
    orderTypeName: String(r.OrderTypeName ?? '').trim(),
    itemNumber: String(r.ITEMNUMBER ?? '').trim(),
    itemName: String(r.ITEMNAME ?? '').trim(),
    qty: Number(r.qty ?? 0),
    grossAmount: Number(r.AmtTotal ?? 0),
    itemDiscount: Number(r.itemDiscount ?? 0),
    netSales: Number(r.netsales ?? 0),
  }));
}

async function queryFocFromRaw(params: {
  pool: sql.ConnectionPool;
  orderTypeCol: string;
  dateFrom: string;
  dateTo: string;
  isAllStores: boolean;
  trimmedLocation: string;
  allowedStores: string[] | undefined;
  orderTypes: string[];
}): Promise<FocItemRow[]> {
  const {
    pool,
    orderTypeCol,
    dateFrom,
    dateTo,
    isAllStores,
    trimmedLocation,
    allowedStores,
    orderTypes,
  } = params;

  const request = pool
    .request()
    .input('dateFrom', sql.Date, dateFrom)
    .input('dateTo', sql.Date, dateTo);

  const locWhere = buildLocationFilter(
    request,
    isAllStores,
    trimmedLocation,
    allowedStores,
    'd.locationname'
  );
  const otExpr = `LTRIM(RTRIM(CAST(d.[${orderTypeCol}] AS VARCHAR(100))))`;
  const otWhere = bindOrderTypeInClause(request, orderTypes, otExpr);

  const res = await request.query(`
    SELECT
      LTRIM(RTRIM(ISNULL(d.locationname, ''))) AS Locationname,
      ${otExpr} AS OrderTypeName,
      LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS ITEMNUMBER,
      LTRIM(RTRIM(ISNULL(MAX(d.ITEMNAME), ''))) AS ITEMNAME,
      SUM(ISNULL(d.LINECOUNT, 0)) AS qty,
      SUM(ISNULL(d.LINETOTAL, 0)) AS AmtTotal,
      ROUND(
        SUM(
          ISNULL(d.LessVAT, 0) +
          ISNULL(d.LessSC, 0) +
          ISNULL(d.LessPWD, 0) +
          ISNULL(d.lessEMP, 0) +
          ISNULL(d.lessNationalAth, 0)
        ),
        2
      ) AS itemDiscount,
      SUM(ISNULL(d.netsales, 0)) AS netsales
    FROM dbo.dts_details d
    WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
      AND d.TRANSACTIONTYPE = 'Item Sale'
      AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
      AND LTRIM(RTRIM(ISNULL(d.REVENUECENTERNAME, ''))) = 'FOC WASTE'
      ${locWhere}
      ${otWhere}
    GROUP BY
      LTRIM(RTRIM(ISNULL(d.locationname, ''))),
      ${otExpr},
      LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50))))
    ORDER BY
      Locationname ASC,
      OrderTypeName ASC,
      ITEMNUMBER ASC
  `);

  return res.recordset.map((r) => ({
    locationName: String(r.Locationname ?? '').trim(),
    orderTypeName: String(r.OrderTypeName ?? '').trim(),
    itemNumber: String(r.ITEMNUMBER ?? '').trim(),
    itemName: String(r.ITEMNAME ?? '').trim(),
    qty: Number(r.qty ?? 0),
    grossAmount: Number(r.AmtTotal ?? 0),
    itemDiscount: Number(r.itemDiscount ?? 0),
    netSales: Number(r.netsales ?? 0),
  }));
}

function mergeFocRows(lists: FocItemRow[][]): FocItemRow[] {
  const map = new Map<string, FocItemRow>();
  for (const list of lists) {
    for (const r of list) {
      const key = `${r.locationName}||${r.orderTypeName}||${r.itemNumber}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...r });
      } else {
        if (!existing.itemName && r.itemName) existing.itemName = r.itemName;
        existing.qty += r.qty;
        existing.grossAmount += r.grossAmount;
        existing.itemDiscount += r.itemDiscount;
        existing.netSales += r.netSales;
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      a.locationName.localeCompare(b.locationName) ||
      a.orderTypeName.localeCompare(b.orderTypeName) ||
      a.itemNumber.localeCompare(b.itemNumber, undefined, { numeric: true })
  );
}

/**
 * POST /api/reports/menu-item/by-foc
 * Returns all items under REVENUECENTERNAME = 'FOC WASTE' and Marketing FOC OrderTypes,
 * grouped by (locationname, ordertypename, itemnumber).
 */
menuItemRouter.post('/by-foc', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo, orderTypes: requestedOrderTypes } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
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

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);
  const effectiveOrderTypes = parseFocOrderTypes(requestedOrderTypes);

  try {
    const pool = await getPool();
    const coverage = await getAggMenuItemCoverage(pool);
    const plan = resolveQueryPlan(fromStr, toStr, coverage.foc);

    const guardrailError = checkRawAllStoresGuardrail(
      plan,
      isAllStores,
      'dbo.agg_daily_menuitem (with ordertypename)',
      coverage.foc
    );
    if (guardrailError) {
      res.status(400).json({ error: guardrailError });
      return;
    }

    let rows: FocItemRow[];
    if (plan.mode === 'aggregate') {
      rows = await queryFocFromAgg({
        pool,
        dateFrom: plan.aggFrom!,
        dateTo: plan.aggTo!,
        isAllStores,
        trimmedLocation,
        allowedStores: req.allowedStoreNames,
        orderTypes: effectiveOrderTypes,
      });
    } else {
      const meta = await resolveDtsDetailsMeta(pool);
      if (!meta.orderTypeCol) {
        res.status(500).json({
          error: 'ORDERTYPENAME column was not found on dbo.dts_details.',
        });
        return;
      }

      if (plan.mode === 'hybrid') {
        const [aggRows, rawRows] = await Promise.all([
          queryFocFromAgg({
            pool,
            dateFrom: plan.aggFrom!,
            dateTo: plan.aggTo!,
            isAllStores,
            trimmedLocation,
            allowedStores: req.allowedStoreNames,
            orderTypes: effectiveOrderTypes,
          }),
          queryFocFromRaw({
            pool,
            orderTypeCol: meta.orderTypeCol,
            dateFrom: plan.rawFrom!,
            dateTo: plan.rawTo!,
            isAllStores,
            trimmedLocation,
            allowedStores: req.allowedStoreNames,
            orderTypes: effectiveOrderTypes,
          }),
        ]);
        rows = mergeFocRows([aggRows, rawRows]);
      } else {
        rows = await queryFocFromRaw({
          pool,
          orderTypeCol: meta.orderTypeCol,
          dateFrom: plan.rawFrom!,
          dateTo: plan.rawTo!,
          isAllStores,
          trimmedLocation,
          allowedStores: req.allowedStoreNames,
          orderTypes: effectiveOrderTypes,
        });
      }
    }

    const totals = rows.reduce(
      (acc, r) => {
        acc.qty += r.qty;
        acc.grossAmount += r.grossAmount;
        acc.itemDiscount += r.itemDiscount;
        acc.netSales += r.netSales;
        return acc;
      },
      { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 }
    );

    res.json({
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom: fromStr,
        dateTo: toStr,
      },
      dataSource: plan.mode,
      aggregateCoverage: coverage.foc,
      orderTypes: [...FOC_MARKETING_ORDER_TYPES],
      rows,
      totals,
    });
  } catch (error) {
    console.error('Error fetching Menu Item by FOC:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item by FOC: ${(error as Error).message}`,
    });
  }
});
