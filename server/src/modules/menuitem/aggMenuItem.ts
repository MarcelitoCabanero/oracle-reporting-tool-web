import type { sql } from '../../database/db.js';
import type { ResolvedLocationFilter } from '../auth/storeScope.js';

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_RAW_ALL_STORES_DAYS = 31;
export const MAX_HYBRID_TRAILING_DAYS = 7;
export const COVERAGE_CACHE_TTL_MS = 60_000;

export type DataSourceMode = 'aggregate' | 'hybrid' | 'raw';

export interface CoverageWindow {
  minDate: string;
  maxDate: string;
}

export interface AggMenuItemCoverage {
  daily: CoverageWindow | null;
  hourly: CoverageWindow | null;
  foc: CoverageWindow | null;
  dailyHasCheckCount: boolean;
  hourlyHasCheckCount: boolean;
}

export interface QueryPlan {
  mode: DataSourceMode;
  aggFrom?: string;
  aggTo?: string;
  rawFrom?: string;
  rawTo?: string;
}

interface AggCoverageCache extends AggMenuItemCoverage {
  checkedAt: number;
}

let cachedCoverage: AggCoverageCache | null = null;

export function formatDateOnly(value: unknown): string {
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value ?? '').trim();
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

export function daysBetweenIso(from: string, to: string): number {
  const fromMs = new Date(`${from}T00:00:00Z`).getTime();
  const toMs = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateIsoDateRange(
  dateFrom: unknown,
  dateTo: unknown,
): { ok: true; dateFrom: string; dateTo: string } | { ok: false; error: string } {
  const fromStr = String(dateFrom ?? '').trim();
  const toStr = String(dateTo ?? '').trim();
  if (!isValidIsoDate(fromStr) || !isValidIsoDate(toStr)) {
    return { ok: false, error: 'Valid Date From and Date To (YYYY-MM-DD) are required.' };
  }
  if (toStr < fromStr) {
    return { ok: false, error: 'Date To cannot be earlier than Date From.' };
  }
  return { ok: true, dateFrom: fromStr, dateTo: toStr };
}

export async function getAggMenuItemCoverage(
  pool: sql.ConnectionPool,
): Promise<AggMenuItemCoverage> {
  const now = Date.now();
  if (cachedCoverage && now - cachedCoverage.checkedAt < COVERAGE_CACHE_TTL_MS) {
    return {
      daily: cachedCoverage.daily,
      hourly: cachedCoverage.hourly,
      foc: cachedCoverage.foc,
      dailyHasCheckCount: cachedCoverage.dailyHasCheckCount,
      hourlyHasCheckCount: cachedCoverage.hourlyHasCheckCount,
    };
  }

  const probeTable = async (
    tableName: string,
  ): Promise<{ window: CoverageWindow | null; hasCheckCount: boolean }> => {
    try {
      const res = await pool.request().query(`
        IF OBJECT_ID('dbo.${tableName}', 'U') IS NOT NULL
          SELECT
            MIN(businessdate) AS minDate,
            MAX(businessdate) AS maxDate,
            CASE WHEN COL_LENGTH('dbo.${tableName}', 'check_count') IS NOT NULL THEN 1 ELSE 0 END AS hasCheckCount
          FROM dbo.${tableName};
        ELSE
          SELECT CAST(NULL AS DATE) AS minDate, CAST(NULL AS DATE) AS maxDate, 0 AS hasCheckCount;
      `);
      const row = res.recordset[0];
      const hasCheckCount = row?.hasCheckCount === 1;
      if (!row?.minDate || !row?.maxDate) return { window: null, hasCheckCount };
      return {
        window: {
          minDate: formatDateOnly(row.minDate),
          maxDate: formatDateOnly(row.maxDate),
        },
        hasCheckCount,
      };
    } catch {
      return { window: null, hasCheckCount: false };
    }
  };

  const probeDailyFocSupport = async (
    dailyCoverage: CoverageWindow | null,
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

  const [dailyProbe, hourlyProbe] = await Promise.all([
    probeTable('agg_daily_menuitem'),
    probeTable('agg_hourly_menuitem'),
  ]);
  const foc = await probeDailyFocSupport(dailyProbe.window);

  const result: AggMenuItemCoverage = {
    daily: dailyProbe.window,
    hourly: hourlyProbe.window,
    foc,
    dailyHasCheckCount: dailyProbe.hasCheckCount,
    hourlyHasCheckCount: hourlyProbe.hasCheckCount,
  };
  cachedCoverage = { checkedAt: now, ...result };
  return result;
}

export function resolveQueryPlan(
  dateFrom: string,
  dateTo: string,
  coverage: CoverageWindow | null,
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

export function checkRawAllStoresGuardrail(
  plan: QueryPlan,
  locationSelection: ResolvedLocationFilter,
  tableLabel: string,
  coverage: CoverageWindow | null,
): string | null {
  const isHeavyMultiRaw =
    locationSelection.isAllStores || locationSelection.selectedLocations.length > 10;
  if (!isHeavyMultiRaw || plan.mode !== 'raw' || !plan.rawFrom || !plan.rawTo) {
    return null;
  }
  const spanDays = daysBetweenIso(plan.rawFrom, plan.rawTo) + 1;
  if (spanDays <= MAX_RAW_ALL_STORES_DAYS) {
    return null;
  }

  const coverageHint = coverage
    ? `${tableLabel} currently covers ${coverage.minDate} to ${coverage.maxDate}. Backfill the requested dates using dbo.usp_Backfill_agg_daily_menuitem.`
    : `${tableLabel} is not populated yet. Run database/007_menu_item_aggregates.sql and dbo.usp_Backfill_agg_daily_menuitem to enable fast multi-month ALL STORES queries.`;

  return `Multi-store raw query is limited to ${MAX_RAW_ALL_STORES_DAYS} days when pre-aggregated data is unavailable (requested ${spanDays} days). ${coverageHint}`;
}
