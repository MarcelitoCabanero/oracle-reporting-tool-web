import type { StoreSearchOption } from '../../components/common/StoreSearchSelect';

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
  scDiscQty: number;
  scDiscAmt: number;
  pwdDiscQty: number;
  pwdDiscAmt: number;
  empDiscQty: number;
  empDiscAmt: number;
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
  familyTreatsQty: number;
  hotFoodQty: number;
  premiumDonutsQty: number;
  sigDrinks20gQty: number;
  sigDrinks10gQty: number;
  merchandiseQty: number;
  merchandiseAmt: number;
  ecoBagQty: number;
  ecoBagAmt: number;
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
  last4Hours: Last4HoursEntry[];
}

export interface ViberSalesSummary {
  totalSubmitted: number;
  pendingCount: number;
  verifiedCount: number;
  combinedNetSales: number;
}

export interface ViberSalesListResponse {
  tableExists: boolean;
  filters: {
    dateFrom: string;
    dateTo: string;
    locationName: string;
    status: ViberSalesStatusFilter;
    search: string;
  };
  summary: ViberSalesSummary;
  records: ViberSalesListItem[];
}

export interface ViberSalesMutationResponse {
  message: string;
  record: ViberSalesDetail;
}

export class ApiError extends Error {
  status: number;
  record?: ViberSalesDetail;

  constructor(message: string, status: number, record?: ViberSalesDetail) {
    super(message);
    this.status = status;
    this.record = record;
  }
}

async function apiRequest<T>(token: string, url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`,
      res.status,
      body?.record as ViberSalesDetail | undefined
    );
  }
  return body as T;
}

export function fetchViberSalesStores(token: string): Promise<{ stores: StoreSearchOption[] }> {
  return apiRequest(token, '/api/reports/viber-sales/stores');
}

export function fetchViberSalesList(
  token: string,
  params: {
    dateFrom: string;
    dateTo: string;
    locationName: string;
    status: ViberSalesStatusFilter;
    search: string;
  }
): Promise<ViberSalesListResponse> {
  const qs = new URLSearchParams();
  qs.set('dateFrom', params.dateFrom);
  qs.set('dateTo', params.dateTo);
  if (params.locationName) qs.set('locationName', params.locationName);
  if (params.status) qs.set('status', params.status);
  if (params.search.trim()) qs.set('search', params.search.trim());
  return apiRequest(token, `/api/reports/viber-sales?${qs.toString()}`);
}

export function fetchViberSalesDetail(
  token: string,
  eodId: number
): Promise<{ record: ViberSalesDetail }> {
  return apiRequest(token, `/api/reports/viber-sales/${eodId}`);
}

export function verifyViberSalesEod(
  token: string,
  eodId: number
): Promise<ViberSalesMutationResponse> {
  return apiRequest(token, `/api/reports/viber-sales/${eodId}/verify`, { method: 'POST' });
}

export function reopenViberSalesEod(
  token: string,
  eodId: number
): Promise<ViberSalesMutationResponse> {
  return apiRequest(token, `/api/reports/viber-sales/${eodId}/reopen`, { method: 'POST' });
}

/** Format numeric amount in Philippine Peso style (without currency sign). */
export function formatAmount(value: number): string {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatPeso(value: number): string {
  return `₱${formatAmount(value)}`;
}

export function formatQty(value: number): string {
  const n = Number(value || 0);
  const isInt = Math.abs(n - Math.round(n)) < 0.0001;
  return n.toLocaleString('en-PH', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatPct(value: number): string {
  return `${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  })}%`;
}

/** Formats YYYY-MM-DD as "DECEMBER 11, 2026 (FRIDAY)" matching the Desktop Viber EOD header. */
export function formatViberHeaderDate(isoDate: string): string {
  if (!isoDate) return '—';
  const clean = isoDate.includes('T') ? (isoDate.split('T')[0] ?? isoDate) : isoDate;
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return isoDate;
  const dt = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!));
  const month = dt.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }).toUpperCase();
  const day = String(parts[2]!).padStart(2, '0');
  const year = parts[0]!;
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toUpperCase();
  return `${month} ${day}, ${year} (${weekday})`;
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '—';
  const clean = isoDate.includes('T') ? (isoDate.split('T')[0] ?? isoDate) : isoDate;
  const dt = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function formatPhTimestamp(value: string | null | undefined): string {
  if (!value) return '—';
  const clean = value.endsWith('Z') ? value.slice(0, 19) : value;
  const dt = new Date(clean);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString('en-PH', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
