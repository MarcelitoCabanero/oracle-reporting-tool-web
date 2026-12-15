import type { StoreSearchOption } from '../../components/common/StoreSearchSelect';

export type PayBasis = 'MONTHLY' | 'DAILY';
export type CsStatus = 'OK' | 'WARNING' | 'BREACH' | 'NA';

export interface ManpowerPosition {
  positionCode: string;
  positionName: string;
  shortLabel: string;
  payBasis: PayBasis;
  defaultApplyAgencySc?: boolean;
  sortOrder: number;
}

export interface WageTier {
  tierId: number;
  tierCode: string;
  tierName: string;
  description: string;
  isActive: boolean;
}

export interface RateVersionLine {
  positionCode: string;
  positionName: string;
  shortLabel: string;
  payBasis: PayBasis;
  sortOrder: number;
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

export interface RateVersion {
  versionId: number;
  tierId: number;
  effectiveFrom: string;
  workingDaysPerMonth: number;
  paidHoursPerDay: number;
  shiftHours: number;
  benefitsPct: number;
  agencyScPct: number;
  defaultTranspoDaily: number;
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
  lines: RateVersionLine[];
}

export interface StorePositionOverride {
  positionCode: string;
  basicRateOverride: number | null;
  premiumOverride: number | null;
  allowanceOverride: number | null;
}

export interface StoreRateConfig {
  locationId: number;
  locationName: string;
  orgLocationRef: string;
  tierId: number;
  tierCode: string;
  tierName: string;
  isExplicitlyConfigured: boolean;
  transpoAllowanceDaily: number | null;
  targetCsPct: number;
  overrides: StorePositionOverride[];
}

export interface RateCardsResponse {
  positions: ManpowerPosition[];
  tiers: WageTier[];
  versions: RateVersion[];
  storeConfigs: StoreRateConfig[];
}

export interface OverviewStoreRow {
  locationId: number;
  locationName: string;
  orgLocationRef: string;
  tierId: number;
  tierCode: string;
  tierName: string;
  targetCsPct: number;
  plantillaHc: number;
  existingHc: number;
  headcountGap: number;
  plantillaMonthlyCost: number;
  existingMonthlyCost: number;
  matchedCsPhp: number;
  matchedNetSales: number;
  scheduledMonthCsPhp: number;
  totalActualNetSales: number;
  mtdCsPct: number | null;
  mtdCsStatus: CsStatus;
  plantillaExistingCsPct: number | null;
  encodedSalesDays: number;
  totalSalesDays: number;
  unencodedSalesDays: number;
  exceedsPlantillaCells: number;
}

export interface OverviewResponse {
  year: number;
  month: number;
  totals: {
    storeCount: number;
    plantillaHc: number;
    existingHc: number;
    headcountGap: number;
    plantillaMonthlyCost: number;
    existingMonthlyCost: number;
    matchedCsPhp: number;
    matchedNetSales: number;
    scheduledMonthCsPhp: number;
    totalActualNetSales: number;
    blendedMtdCsPct: number | null;
    storesWithUnencodedDays: number;
    storesOverTargetCs: number;
    storesExceedingPlantilla: number;
  };
  stores: OverviewStoreRow[];
}

export interface PlantillaRow {
  positionCode: string;
  positionName: string;
  shortLabel: string;
  payBasis: PayBasis;
  sortOrder: number;
  dailyRate: number;
  hourlyRate: number;
  monthlyCost: number;
  hasPositionOverride: boolean;
  plantillaCount: number;
  existingCount: number;
  gap: number;
  plantillaMonthlyCost: number;
  existingMonthlyCost: number;
  remarks: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface PlantillaMonthlyCs {
  month: number;
  label: string;
  actualNetSales: number;
  existingCsPct: number | null;
  existingCsStatus: CsStatus;
  plantillaCsPct: number | null;
}

export interface StorePlantillaResponse {
  locationName: string;
  year: number;
  tierId: number | null;
  tierCode: string;
  tierName: string;
  effectiveFrom: string;
  workingDaysPerMonth: number;
  paidHoursPerDay: number;
  shiftHours: number;
  effectiveTranspoDaily: number;
  targetCsPct: number;
  rows: PlantillaRow[];
  totals: {
    plantillaCount: number;
    existingCount: number;
    gap: number;
    plantillaMonthlyCost: number;
    existingMonthlyCost: number;
  };
  monthlyCs: PlantillaMonthlyCs[];
}

export interface DailyBudgetCell {
  headcountMr: number;
  shiftHours: number;
  manHours: number;
  dailyRate: number;
  csPhp: number;
  plantillaCount: number;
  existingCount: number;
  exceedsPlantilla: boolean;
  sourceApp: string | null;
}

export interface DailyBudgetDayRow {
  dayNum: number;
  budgetDate: string;
  actualNetSales: number;
  totalMr: number;
  totalMh: number;
  totalCsPhp: number;
  csPct: number | null;
  csStatus: CsStatus;
  isUnencodedSalesDay: boolean;
  exceedsPlantillaCount: number;
  primarySourceApp: string | null;
  remarks: string;
  cells: Record<string, DailyBudgetCell>;
}

export interface DailyPositionTotal {
  positionCode: string;
  totalMr: number;
  totalMh: number;
  totalCsPhp: number;
  plantillaCount: number;
  existingCount: number;
  isOver26Mandays: boolean;
  isUnderEncodedMandays: boolean;
}

export interface DailyBudgetResponse {
  positions: ManpowerPosition[];
  summary: {
    locationName: string;
    year: number;
    month: number;
    tierId: number;
    tierCode: string;
    tierName: string;
    targetCsPct: number;
    isLockedForDesktop: boolean;
    lockOverride: boolean | null;
    lockReason: string | null;
    matchedDaysCsPhp: number;
    matchedDaysNetSales: number;
    mtdCsPct: number | null;
    mtdCsStatus: CsStatus;
    fullMonthScheduledCsPhp: number;
    fullMonthMh: number;
    totalActualNetSales: number;
    encodedSalesDays: number;
    totalSalesDays: number;
    unencodedSalesDays: number;
    exceedsPlantillaCells: number;
  };
  days: DailyBudgetDayRow[];
  positionTotals: DailyPositionTotal[];
}

const API_BASE = '/api/reports/manpower-budget';

async function apiFetch<T>(
  path: string,
  token: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers ?? {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${response.status}`
    );
  }
  return data as T;
}

export function fetchManpowerStores(token: string): Promise<{ stores: StoreSearchOption[] }> {
  return apiFetch('/stores', token);
}

export function fetchManpowerOverview(
  token: string,
  year: number,
  month: number
): Promise<OverviewResponse> {
  return apiFetch(`/overview?year=${year}&month=${month}`, token);
}

export function fetchRateCards(token: string): Promise<RateCardsResponse> {
  return apiFetch('/rate-cards', token);
}

export function saveWageTierApi(
  token: string,
  payload: {
    tierId?: number | null;
    tierCode: string;
    tierName: string;
    description?: string;
    isActive?: boolean;
  }
): Promise<{ success: boolean; tierId: number }> {
  return apiFetch('/rate-cards/tiers', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function saveRateVersionApi(
  token: string,
  payload: {
    versionId?: number | null;
    tierId: number;
    effectiveFrom: string;
    workingDaysPerMonth: number;
    paidHoursPerDay: number;
    shiftHours: number;
    benefitsPct: number;
    agencyScPct: number;
    defaultTranspoDaily: number;
    notes?: string;
    lines: Array<{
      positionCode: string;
      basicRate: number;
      positionPremium: number;
      monthlyAllowance: number;
      applyAgencySc: boolean;
    }>;
  }
): Promise<{ success: boolean; versionId: number }> {
  return apiFetch('/rate-cards/versions', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function saveStoreConfigApi(
  token: string,
  payload: {
    locationName: string;
    tierId: number;
    transpoAllowanceDaily: number | null;
    targetCsPct: number;
    overrides?: StorePositionOverride[];
  }
): Promise<{ success: boolean }> {
  return apiFetch('/rate-cards/store-config', token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchStorePlantilla(
  token: string,
  locationName: string,
  year: number
): Promise<StorePlantillaResponse> {
  const q = new URLSearchParams({ locationName, year: String(year) });
  return apiFetch(`/plantilla?${q.toString()}`, token);
}

export function saveStorePlantillaApi(
  token: string,
  payload: {
    locationName: string;
    year: number;
    rows: Array<{
      positionCode: string;
      plantillaCount: number;
      existingCount: number;
      remarks: string;
    }>;
  }
): Promise<{ success: boolean; data: StorePlantillaResponse }> {
  return apiFetch('/plantilla', token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchDailyBudget(
  token: string,
  locationName: string,
  year: number,
  month: number
): Promise<DailyBudgetResponse> {
  const q = new URLSearchParams({
    locationName,
    year: String(year),
    month: String(month),
  });
  return apiFetch(`/daily-budget?${q.toString()}`, token);
}

export function saveDailyBudgetApi(
  token: string,
  payload: {
    locationName: string;
    year: number;
    month: number;
    entries: Array<{ budgetDate: string; positionCode: string; headcountMr: number }>;
    remarks: Array<{ budgetDate: string; remarks: string }>;
  }
): Promise<{ success: boolean; data: DailyBudgetResponse }> {
  return apiFetch('/daily-budget', token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function copyPreviousMonthApi(
  token: string,
  payload: { locationName: string; year: number; month: number }
): Promise<{
  success: boolean;
  copiedCells: number;
  sourceYear: number;
  sourceMonth: number;
  data: DailyBudgetResponse;
}> {
  return apiFetch('/daily-budget/copy-previous', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function setMonthLockApi(
  token: string,
  payload: {
    locationName: string;
    year: number;
    month: number;
    isLocked: boolean | null;
    reason?: string | null;
  }
): Promise<{ success: boolean; data: DailyBudgetResponse }> {
  return apiFetch('/daily-budget/lock', token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

/* ---------- Shared Formatting & Live Client Preview Helpers ---------- */

export function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function formatPhp(value: number, showSymbol = true): string {
  const formatted = Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return showSymbol ? `₱${formatted}` : formatted;
}

export function formatPct(decimal: number | null | undefined): string {
  if (decimal === null || decimal === undefined || !Number.isFinite(decimal)) return '—';
  return `${(decimal * 100).toFixed(2)}%`;
}

export function computeLiveRateLine(
  payBasis: PayBasis,
  basicRate: number,
  positionPremium: number,
  monthlyAllowance: number,
  applyAgencySc: boolean,
  params: {
    workingDaysPerMonth: number;
    paidHoursPerDay: number;
    benefitsPct: number;
    agencyScPct: number;
    defaultTranspoDaily: number;
  }
) {
  const workingDays = params.workingDaysPerMonth > 0 ? params.workingDaysPerMonth : 26;
  const paidHours = params.paidHoursPerDay > 0 ? params.paidHoursPerDay : 8;
  const benefitsAmount = round2(basicRate * params.benefitsPct);
  const agencyScAmount = applyAgencySc ? round2(basicRate * params.agencyScPct) : 0;

  if (payBasis === 'MONTHLY') {
    const monthlyCost = round2(
      basicRate +
        basicRate * params.benefitsPct +
        (applyAgencySc ? basicRate * params.agencyScPct : 0) +
        monthlyAllowance
    );
    const dailyRate = round2(monthlyCost / workingDays);
    const hourlyRate = round2(dailyRate / paidHours);
    return { benefitsAmount, agencyScAmount, dailyRate, hourlyRate, monthlyCost };
  }

  const dailyRate = round2(
    basicRate +
      positionPremium +
      params.defaultTranspoDaily +
      basicRate * params.benefitsPct +
      (applyAgencySc ? basicRate * params.agencyScPct : 0)
  );
  const hourlyRate = round2(dailyRate / paidHours);
  const monthlyCost = round2(dailyRate * workingDays);
  return { benefitsAmount, agencyScAmount, dailyRate, hourlyRate, monthlyCost };
}

export function evaluateClientCsStatus(csPct: number | null, targetCsPct: number): CsStatus {
  if (csPct === null || !Number.isFinite(csPct)) return 'NA';
  if (csPct <= targetCsPct) return 'OK';
  if (csPct <= targetCsPct + 0.015) return 'WARNING';
  return 'BREACH';
}

export const MONTH_OPTIONS = [
  { value: 1, label: 'January', short: 'Jan' },
  { value: 2, label: 'February', short: 'Feb' },
  { value: 3, label: 'March', short: 'Mar' },
  { value: 4, label: 'April', short: 'Apr' },
  { value: 5, label: 'May', short: 'May' },
  { value: 6, label: 'June', short: 'Jun' },
  { value: 7, label: 'July', short: 'Jul' },
  { value: 8, label: 'August', short: 'Aug' },
  { value: 9, label: 'September', short: 'Sep' },
  { value: 10, label: 'October', short: 'Oct' },
  { value: 11, label: 'November', short: 'Nov' },
  { value: 12, label: 'December', short: 'Dec' },
];
