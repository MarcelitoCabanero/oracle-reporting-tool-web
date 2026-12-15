import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Inbox,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  StoreSearchSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';
import { useAuth } from '../auth/AuthContext';
import {
  fetchViberSalesList,
  fetchViberSalesStores,
  formatPct,
  formatPeso,
  formatPhTimestamp,
  formatQty,
  formatShortDate,
  type ViberSalesDetail,
  type ViberSalesListItem,
  type ViberSalesStatusFilter,
  type ViberSalesSummary,
} from './viberSalesApi';
import { ViberSalesDetailModal } from './ViberSalesDetailModal';
import './viberSales.css';

const SESSION_KEY = 'oracle-session-viber-sales';

interface SavedSession {
  dateFrom: string;
  dateTo: string;
  locationName: string;
  status: ViberSalesStatusFilter;
  search: string;
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function firstOfMonthIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

function loadSession(): Partial<SavedSession> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<SavedSession>;
  } catch {
    return {};
  }
}

const EMPTY_SUMMARY: ViberSalesSummary = {
  totalSubmitted: 0,
  pendingCount: 0,
  verifiedCount: 0,
  combinedNetSales: 0,
};

export function ViberSalesPage() {
  const { user, token } = useAuth();
  const saved = loadSession();

  const [dateFrom, setDateFrom] = useState<string>(saved.dateFrom ?? daysAgoIso(6));
  const [dateTo, setDateTo] = useState<string>(saved.dateTo ?? todayIso());
  const [locationName, setLocationName] = useState<string>(saved.locationName ?? 'ALL');
  const [statusFilter, setStatusFilter] = useState<ViberSalesStatusFilter>(saved.status ?? 'ALL');
  const [searchInput, setSearchInput] = useState<string>(saved.search ?? '');
  const [appliedSearch, setAppliedSearch] = useState<string>(saved.search ?? '');

  const [stores, setStores] = useState<StoreSearchOption[]>([]);
  const [tableExists, setTableExists] = useState<boolean>(true);
  const [summary, setSummary] = useState<ViberSalesSummary>(EMPTY_SUMMARY);
  const [records, setRecords] = useState<ViberSalesListItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewEodId, setReviewEodId] = useState<number | null>(null);

  const isAdmin = user?.access === 'admin';
  const canVerify = isAdmin || user?.access === 'Area Manager';

  useEffect(() => {
    try {
      const payload: SavedSession = {
        dateFrom,
        dateTo,
        locationName,
        status: statusFilter,
        search: appliedSearch,
      };
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [dateFrom, dateTo, locationName, statusFilter, appliedSearch]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchViberSalesStores(token)
      .then((res) => {
        if (cancelled) return;
        setStores(res.stores);
        setLocationName((prev) => {
          if (prev === 'ALL') return 'ALL';
          if (res.stores.some((s) => s.LOCATIONNAME === prev)) return prev;
          return 'ALL';
        });
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Failed to load stores for Viber Sales:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const loadQueue = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchViberSalesList(token, {
        dateFrom,
        dateTo,
        locationName,
        status: statusFilter,
        search: appliedSearch,
      });
      setTableExists(res.tableExists);
      setSummary(res.summary);
      setRecords(res.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Viber Sales EOD queue.');
    } finally {
      setLoading(false);
    }
  }, [token, dateFrom, dateTo, locationName, statusFilter, appliedSearch]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
  }

  function applyPreset(preset: 'today' | 'last7' | 'month') {
    const today = todayIso();
    if (preset === 'today') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === 'last7') {
      setDateFrom(daysAgoIso(6));
      setDateTo(today);
    } else {
      setDateFrom(firstOfMonthIso());
      setDateTo(today);
    }
  }

  function handleRecordUpdated(updated: ViberSalesDetail) {
    setRecords((prev) => {
      const next = prev
        .map((row) =>
          row.eodId === updated.eodId
            ? {
                ...row,
                status: updated.status,
                verifiedBy: updated.verifiedBy,
                verifiedAt: updated.verifiedAt,
                updatedAt: updated.updatedAt,
                netSales: updated.netSales,
                netSalesAchievePct: updated.netSalesAchievePct,
                cumAchievePct: updated.cumAchievePct,
                customerCount: updated.customerCount,
                apc: updated.apc,
                manHours: updated.manHours,
                csPct: updated.csPct,
                allocWastePct: updated.allocWastePct,
                managerName: updated.managerName,
                remarks: updated.remarks,
              }
            : row
        )
        .filter((row) => statusFilter === 'ALL' || row.status === statusFilter);

      let pendingCount = 0;
      let verifiedCount = 0;
      let combinedNetSales = 0;
      for (const r of next) {
        if (r.status === 'Verified') verifiedCount += 1;
        else pendingCount += 1;
        combinedNetSales += r.netSales;
      }
      setSummary({
        totalSubmitted: next.length,
        pendingCount,
        verifiedCount,
        combinedNetSales: Math.round((combinedNetSales + Number.EPSILON) * 100) / 100,
      });
      return next;
    });
  }

  if (!token) return null;

  const today = todayIso();
  const isTodayPreset = dateFrom === today && dateTo === today;
  const isLast7Preset = dateFrom === daysAgoIso(6) && dateTo === today;
  const isMonthPreset = dateFrom === firstOfMonthIso() && dateTo === today;

  return (
    <div className="vs-workspace">
      {/* Page Heading */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div>
          <h4 className="fw-bold mb-1">Viber Sales — EOD Verification</h4>
          <p className="text-secondary small mb-0">
            Review store End-of-Day submissions synced from Desktop, verify &amp; lock snapshots, or reopen reports for corrections.
          </p>
        </div>

        <span className="vs-role-pill">
          <ShieldCheck size={14} />
          {isAdmin
            ? 'Admin · Verify & Reopen'
            : canVerify
              ? 'Area Manager · Verify & Reopen'
              : `${user?.access ?? 'Viewer'} · Read-only`}
        </span>
      </div>

      {/* Filters */}
      <section className="vs-panel">
        <form className="vs-filter-bar" onSubmit={handleSearchSubmit}>
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div className="vs-preset-group" role="group" aria-label="Date range presets">
              <button
                type="button"
                className={`vs-preset-btn ${isTodayPreset ? 'active' : ''}`}
                onClick={() => applyPreset('today')}
              >
                Today
              </button>
              <button
                type="button"
                className={`vs-preset-btn ${isLast7Preset ? 'active' : ''}`}
                onClick={() => applyPreset('last7')}
              >
                Last 7 Days
              </button>
              <button
                type="button"
                className={`vs-preset-btn ${isMonthPreset ? 'active' : ''}`}
                onClick={() => applyPreset('month')}
              >
                This Month
              </button>
            </div>

            <button
              type="button"
              className="btn btn-sm btn-light border d-inline-flex align-items-center gap-1"
              onClick={() => void loadQueue()}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="vs-filter-grid">
            <div className="vs-filter-field" style={{ gridColumn: 'span 2' }}>
              <label htmlFor="vs-date-from" className="vs-filter-label">
                Business Date From
              </label>
              <input
                id="vs-date-from"
                type="date"
                className="form-control form-control-sm"
                value={dateFrom}
                max={dateTo}
                onChange={(e) => setDateFrom(e.target.value)}
              />
            </div>

            <div className="vs-filter-field" style={{ gridColumn: 'span 2' }}>
              <label htmlFor="vs-date-to" className="vs-filter-label">
                Business Date To
              </label>
              <input
                id="vs-date-to"
                type="date"
                className="form-control form-control-sm"
                value={dateTo}
                min={dateFrom}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>

            <div className="vs-filter-field" style={{ gridColumn: 'span 3' }}>
              <label htmlFor="vs-store-select" className="vs-filter-label">
                Store / Location
              </label>
              <StoreSearchSelect
                id="vs-store-select"
                stores={stores}
                value={locationName}
                onChange={setLocationName}
                includeAllOption
                allOptionLabel="ALL STORES"
                inputClassName="form-select form-select-sm"
              />
            </div>

            <div className="vs-filter-field" style={{ gridColumn: 'span 2' }}>
              <label htmlFor="vs-status-filter" className="vs-filter-label">
                Status
              </label>
              <select
                id="vs-status-filter"
                className="form-select form-select-sm"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ViberSalesStatusFilter)}
              >
                <option value="ALL">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Verified">Verified</option>
              </select>
            </div>

            <div className="vs-filter-field" style={{ gridColumn: 'span 3' }}>
              <label htmlFor="vs-search-input" className="vs-filter-label">
                Search (Manager / Verified By / Remarks)
              </label>
              <div className="input-group input-group-sm">
                <input
                  id="vs-search-input"
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Type name or remark..."
                  value={searchInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchInput(val);
                    if (val.trim() === '' && appliedSearch !== '') {
                      setAppliedSearch('');
                    }
                  }}
                />
                <button type="submit" className="btn btn-primary btn-sm" aria-label="Search">
                  <Search size={13} />
                </button>
              </div>
            </div>
          </div>
        </form>
      </section>

      {/* Summary KPI Ledger Strip */}
      <section className="vs-ledger-strip" aria-label="EOD verification summary">
        <div className="vs-ledger-cell">
          <div className="vs-ledger-label">Total Submitted</div>
          <div className="vs-ledger-value">{formatQty(summary.totalSubmitted)}</div>
          <div className="vs-ledger-sub">
            {formatShortDate(dateFrom)} – {formatShortDate(dateTo)}
          </div>
        </div>
        <div className="vs-ledger-cell">
          <div className="vs-ledger-label">Pending Verification</div>
          <div
            className={`vs-ledger-value ${summary.pendingCount > 0 ? 'is-pending' : ''}`}
          >
            {formatQty(summary.pendingCount)}
          </div>
          <div className="vs-ledger-sub">Awaiting HQ review &amp; lock</div>
        </div>
        <div className="vs-ledger-cell">
          <div className="vs-ledger-label">Verified &amp; Locked</div>
          <div className="vs-ledger-value is-verified">{formatQty(summary.verifiedCount)}</div>
          <div className="vs-ledger-sub">
            {summary.totalSubmitted > 0
              ? `${Math.round((summary.verifiedCount / summary.totalSubmitted) * 100)}% verified`
              : '0% verified'}
          </div>
        </div>
        <div className="vs-ledger-cell">
          <div className="vs-ledger-label">Combined Net Sales</div>
          <div className="vs-ledger-value">{formatPeso(summary.combinedNetSales)}</div>
          <div className="vs-ledger-sub">Across matching submissions</div>
        </div>
      </section>

      {/* Error Banner */}
      {error && (
        <div className="alert alert-danger mb-0 small d-flex align-items-center gap-2" role="alert">
          <AlertCircle size={16} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Verification Queue Table */}
      <section className="vs-panel overflow-hidden">
        {!tableExists ? (
          <div className="vs-empty-state">
            <Inbox size={30} className="mb-2 text-secondary" />
            <div className="fw-semibold text-body mb-1">
              Waiting for Desktop Viber Sales EOD Sync
            </div>
            <div className="small mx-auto" style={{ maxWidth: 460 }}>
              The table <code>dbo.dts_viber_sales_eod</code> has not been created in OracleDB yet.
              Once a store submits an EOD report from the Desktop app, it will appear here automatically.
            </div>
          </div>
        ) : loading && records.length === 0 ? (
          <div className="vs-empty-state">
            <div className="spinner-border spinner-border-sm text-primary me-2" role="status" />
            <span>Loading EOD verification queue...</span>
          </div>
        ) : records.length === 0 ? (
          <div className="vs-empty-state">
            <Inbox size={28} className="mb-2 text-secondary" />
            <div className="fw-semibold text-body mb-1">No EOD submissions found</div>
            <div className="small">
              Adjust your date range, store filter, or status filter to view submitted reports.
            </div>
          </div>
        ) : (
          <div className="vs-table-wrap">
            <table className="vs-table">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Business Date</th>
                  <th className="vs-num">Net Sales &amp; Ach %</th>
                  <th className="vs-num">Cum %</th>
                  <th className="vs-num">CC</th>
                  <th className="vs-num">APC</th>
                  <th className="vs-num">MH</th>
                  <th className="vs-num">CS %</th>
                  <th className="vs-num">Waste %</th>
                  <th>Manager</th>
                  <th>Status</th>
                  <th>Submitted At</th>
                  <th>Verified By &amp; At</th>
                  <th className="text-end">Action</th>
                </tr>
              </thead>
              <tbody>
                {records.map((row) => {
                  const isVerified = row.status === 'Verified';
                  return (
                    <tr key={row.eodId}>
                      <td className="fw-semibold text-nowrap">{row.locationName}</td>
                      <td className="text-nowrap">{formatShortDate(row.businessDate)}</td>
                      <td className="vs-num">
                        <span className="fw-semibold">{formatPeso(row.netSales)}</span>
                        <span className="vs-cell-sub">{formatPct(row.netSalesAchievePct)}</span>
                      </td>
                      <td className="vs-num">{formatPct(row.cumAchievePct)}</td>
                      <td className="vs-num">{formatQty(row.customerCount)}</td>
                      <td className="vs-num">{formatPeso(row.apc)}</td>
                      <td className="vs-num">{formatQty(row.manHours)}</td>
                      <td className="vs-num">{formatPct(row.csPct)}</td>
                      <td className="vs-num">{formatPct(row.allocWastePct)}</td>
                      <td>
                        <span>{row.managerName || '—'}</span>
                        {row.remarks && (
                          <span
                            className="vs-cell-sub text-truncate"
                            style={{ maxWidth: 160 }}
                            title={row.remarks}
                          >
                            {row.remarks}
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`vs-status-badge ${isVerified ? 'is-verified' : 'is-pending'}`}
                        >
                          {isVerified ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                          <span>{row.status}</span>
                        </span>
                      </td>
                      <td className="text-nowrap">
                        <span>{formatPhTimestamp(row.submittedAt)}</span>
                      </td>
                      <td className="text-nowrap">
                        {isVerified ? (
                          <>
                            <span className="fw-semibold">{row.verifiedBy || 'Verified'}</span>
                            <span className="vs-cell-sub">
                              {formatPhTimestamp(row.verifiedAt)}
                            </span>
                          </>
                        ) : (
                          <span className="text-secondary">—</span>
                        )}
                      </td>
                      <td className="text-end text-nowrap">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                          onClick={() => setReviewEodId(row.eodId)}
                        >
                          <Eye size={13} />
                          <span>Review</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ViberSalesDetailModal
        eodId={reviewEodId}
        token={token}
        canVerify={canVerify}
        onClose={() => setReviewEodId(null)}
        onRecordUpdated={handleRecordUpdated}
      />
    </div>
  );
}
