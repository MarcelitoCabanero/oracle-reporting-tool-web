export type PayBasis = 'MONTHLY' | 'DAILY';
export type CsStatus = 'OK' | 'WARNING' | 'BREACH' | 'NA';

export const CS_WARNING_BUFFER = 0.015; // +1.5% warning band above target_cs_pct

export interface RateVersionParams {
  workingDaysPerMonth: number;
  paidHoursPerDay: number;
  shiftHours: number;
  benefitsPct: number;
  agencyScPct: number;
  defaultTranspoDaily: number;
}

export interface RateLineInput {
  positionCode: string;
  payBasis: PayBasis;
  basicRate: number;
  positionPremium: number;
  monthlyAllowance: number;
  applyAgencySc: boolean;
}

export interface StoreRateOverrideInput {
  transpoAllowanceDaily?: number | null;
  basicRateOverride?: number | null;
  premiumOverride?: number | null;
  allowanceOverride?: number | null;
}

export interface ComputedPositionRate {
  positionCode: string;
  payBasis: PayBasis;
  basicRate: number;
  positionPremium: number;
  monthlyAllowance: number;
  effectiveTranspoDaily: number;
  applyAgencySc: boolean;
  benefitsAmount: number;
  agencyScAmount: number;
  dailyRate: number;
  hourlyRate: number;
  monthlyCost: number;
}

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Canonical rate calculation matching dbo.usp_GetManpowerEffectiveRates.
 * - MONTHLY (SM, ASM, SHM, MT):
 *     monthly = ROUND(basic + basic*ben + (sc? basic*sc : 0) + allowance, 2)
 *     daily   = ROUND(monthly / workingDays, 2)
 *     hourly  = ROUND(daily / paidHours, 2)
 * - DAILY (TL, Baker, Barista, FL, IC, Utility, Maintenance):
 *     daily   = ROUND(basic + premium + transpo + basic*ben + (sc? basic*sc : 0), 2)
 *     hourly  = ROUND(daily / paidHours, 2)
 *     monthly = ROUND(daily * workingDays, 2)
 */
export function computePositionRate(
  line: RateLineInput,
  params: RateVersionParams,
  override?: StoreRateOverrideInput
): ComputedPositionRate {
  const basicRate = override?.basicRateOverride ?? line.basicRate;
  const positionPremium = override?.premiumOverride ?? line.positionPremium;
  const monthlyAllowance = override?.allowanceOverride ?? line.monthlyAllowance;
  const effectiveTranspoDaily =
    override?.transpoAllowanceDaily !== undefined && override.transpoAllowanceDaily !== null
      ? override.transpoAllowanceDaily
      : params.defaultTranspoDaily;

  const workingDays = params.workingDaysPerMonth > 0 ? params.workingDaysPerMonth : 26;
  const paidHours = params.paidHoursPerDay > 0 ? params.paidHoursPerDay : 8;

  const benefitsAmount = round2(basicRate * params.benefitsPct);
  const agencyScAmount = line.applyAgencySc ? round2(basicRate * params.agencyScPct) : 0;

  if (line.payBasis === 'MONTHLY') {
    const rawMonthly =
      basicRate +
      basicRate * params.benefitsPct +
      (line.applyAgencySc ? basicRate * params.agencyScPct : 0) +
      monthlyAllowance;
    const monthlyCost = round2(rawMonthly);
    const dailyRate = round2(monthlyCost / workingDays);
    const hourlyRate = round2(dailyRate / paidHours);

    return {
      positionCode: line.positionCode,
      payBasis: 'MONTHLY',
      basicRate,
      positionPremium: 0,
      monthlyAllowance,
      effectiveTranspoDaily: 0,
      applyAgencySc: line.applyAgencySc,
      benefitsAmount,
      agencyScAmount,
      dailyRate,
      hourlyRate,
      monthlyCost,
    };
  }

  const rawDaily =
    basicRate +
    positionPremium +
    effectiveTranspoDaily +
    basicRate * params.benefitsPct +
    (line.applyAgencySc ? basicRate * params.agencyScPct : 0);
  const dailyRate = round2(rawDaily);
  const hourlyRate = round2(dailyRate / paidHours);
  const monthlyCost = round2(dailyRate * workingDays);

  return {
    positionCode: line.positionCode,
    payBasis: 'DAILY',
    basicRate,
    positionPremium,
    monthlyAllowance: 0,
    effectiveTranspoDaily,
    applyAgencySc: line.applyAgencySc,
    benefitsAmount,
    agencyScAmount,
    dailyRate,
    hourlyRate,
    monthlyCost,
  };
}

export function evaluateCsStatus(csPct: number | null, targetCsPct: number): CsStatus {
  if (csPct === null || !Number.isFinite(csPct)) return 'NA';
  if (csPct <= targetCsPct) return 'OK';
  if (csPct <= targetCsPct + CS_WARNING_BUFFER) return 'WARNING';
  return 'BREACH';
}

export interface DailyBudgetSummaryInput {
  actualNetSales: number;
  totalMr: number;
  totalCsPhp: number;
}

export interface MatchedMtdSummary {
  matchedDaysCsPhp: number;
  matchedDaysNetSales: number;
  mtdCsPct: number | null;
  mtdCsStatus: CsStatus;
  fullMonthScheduledCsPhp: number;
  totalActualNetSales: number;
  encodedSalesDays: number;
  totalSalesDays: number;
  unencodedSalesDays: number;
}

/**
 * Computes Matched-Days MTD CS% (only days where BOTH actualNetSales > 0 AND totalMr > 0),
 * preventing pre-scheduled future days from distorting live CS%.
 */
export function computeMatchedMtdSummary(
  days: DailyBudgetSummaryInput[],
  targetCsPct: number
): MatchedMtdSummary {
  let matchedDaysCsPhp = 0;
  let matchedDaysNetSales = 0;
  let fullMonthScheduledCsPhp = 0;
  let totalActualNetSales = 0;
  let encodedSalesDays = 0;
  let totalSalesDays = 0;
  let unencodedSalesDays = 0;

  for (const day of days) {
    fullMonthScheduledCsPhp += day.totalCsPhp;
    totalActualNetSales += day.actualNetSales;

    if (day.actualNetSales > 0) {
      totalSalesDays += 1;
      if (day.totalMr > 0) {
        encodedSalesDays += 1;
        matchedDaysCsPhp += day.totalCsPhp;
        matchedDaysNetSales += day.actualNetSales;
      } else {
        unencodedSalesDays += 1;
      }
    }
  }

  matchedDaysCsPhp = round2(matchedDaysCsPhp);
  matchedDaysNetSales = round2(matchedDaysNetSales);
  fullMonthScheduledCsPhp = round2(fullMonthScheduledCsPhp);
  totalActualNetSales = round2(totalActualNetSales);

  const mtdCsPct =
    matchedDaysNetSales > 0 ? matchedDaysCsPhp / matchedDaysNetSales : null;

  return {
    matchedDaysCsPhp,
    matchedDaysNetSales,
    mtdCsPct,
    mtdCsStatus: evaluateCsStatus(mtdCsPct, targetCsPct),
    fullMonthScheduledCsPhp,
    totalActualNetSales,
    encodedSalesDays,
    totalSalesDays,
    unencodedSalesDays,
  };
}

export function isMonthLockedForDesktop(
  budgetYear: number,
  budgetMonth: number,
  lockOverride: boolean | null,
  today: Date = new Date()
): boolean {
  if (lockOverride !== null) return lockOverride;
  const firstOfTarget = Date.UTC(budgetYear, budgetMonth - 1, 1);
  const firstOfCurrent = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
  return firstOfTarget < firstOfCurrent;
}

export function canEditManpowerData(access: string | undefined): boolean {
  const normalized = (access ?? '').trim().toLowerCase();
  return normalized === 'admin' || normalized === 'area manager';
}
