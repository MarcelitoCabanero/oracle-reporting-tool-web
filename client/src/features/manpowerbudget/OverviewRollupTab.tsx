import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import {
  MONTH_OPTIONS,
  formatPct,
  formatPhp,
  type CsStatus,
  type OverviewResponse,
} from './manpowerBudgetApi';
import { exportOverviewToExcel } from './manpowerExport';

interface OverviewRollupTabProps {
  year: number;
  month: number;
  onChangeYear: (year: number) => void;
  onChangeMonth: (month: number) => void;
  data: OverviewResponse | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onOpenStore: (locationName: string, target: 'plantilla' | 'daily') => void;
}

type FilterMode = 'all' | 'alerts' | 'vacancies' | 'over_cs';

function csPillClass(status: CsStatus): string {
  if (status === 'OK') return 'mp-pill mp-pill-ok';
  if (status === 'WARNING') return 'mp-pill mp-pill-warn';
  if (status === 'BREACH') return 'mp-pill mp-pill-breach';
  return 'mp-pill mp-pill-neutral';
}

export function OverviewRollupTab({
  year,
  month,
  onChangeYear,
  onChangeMonth,
  data,
  loading,
  error,
  onReload,
  onOpenStore,
}: OverviewRollupTabProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [tierFilter, setTierFilter] = useState<string>('ALL');

  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return [current - 2, current - 1, current, current + 1];
  }, []);

  const tierCodes = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.stores.map((s) => s.tierCode))).sort();
  }, [data]);

  const filteredStores = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.stores.filter((s) => {
      if (tierFilter !== 'ALL' && s.tierCode !== tierFilter) return false;
      if (
        q &&
        !s.locationName.toLowerCase().includes(q) &&
        !s.orgLocationRef.toLowerCase().includes(q) &&
        !s.tierCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (filterMode === 'alerts') {
        return (
          s.unencodedSalesDays > 0 ||
          s.mtdCsStatus === 'BREACH' ||
          s.exceedsPlantillaCells > 0
        );
      }
      if (filterMode === 'vacancies') return s.headcountGap < 0;
      if (filterMode === 'over_cs') return s.mtdCsStatus === 'BREACH' || s.mtdCsStatus === 'WARNING';
      return true;
    });
  }, [data, search, filterMode, tierFilter]);

  const totals = data?.totals;

  return (
    <div className="d-flex flex-column gap-3">
      {/* Horizontal Ledger Summary */}
      <div className="mp-ledger-strip">
        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Existing vs. Plantilla Headcount</div>
          <div className="mp-ledger-value">
            {totals ? `${totals.existingHc.toLocaleString()} / ${totals.plantillaHc.toLocaleString()}` : '—'}
          </div>
          <div className="mp-ledger-sub">
            {totals ? (
              totals.headcountGap === 0 ? (
                'On target across scoped stores'
              ) : totals.headcountGap < 0 ? (
                <span className="text-warning fw-semibold">
                  {Math.abs(totals.headcountGap)} net vacancies
                </span>
              ) : (
                <span className="text-danger fw-semibold">
                  +{totals.headcountGap} over plantilla
                </span>
              )
            ) : (
              'Loading headcount...'
            )}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Monthly Existing Labor Cost</div>
          <div className="mp-ledger-value">
            {totals ? formatPhp(totals.existingMonthlyCost) : '—'}
          </div>
          <div className="mp-ledger-sub">
            {totals
              ? `Plantilla budget: ${formatPhp(totals.plantillaMonthlyCost)}`
              : '26-day baseline'}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Blended MTD Matched CS %</div>
          <div className="mp-ledger-value">
            {totals ? formatPct(totals.blendedMtdCsPct) : '—'}
          </div>
          <div className="mp-ledger-sub">
            {totals && totals.matchedNetSales > 0
              ? `${formatPhp(totals.matchedCsPhp)} ÷ ${formatPhp(totals.matchedNetSales)}`
              : 'Matched days with POS sales & MR'}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Integrity & Compliance Flags</div>
          <div className="mp-ledger-value">
            {totals
              ? `${totals.storesWithUnencodedDays + totals.storesOverTargetCs}`
              : '—'}
          </div>
          <div className="mp-ledger-sub">
            {totals
              ? `${totals.storesWithUnencodedDays} unencoded · ${totals.storesOverTargetCs} over CS% · ${totals.storesExceedingPlantilla} over plantilla`
              : 'Checking store compliance...'}
          </div>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger py-2 px-3 mb-0 d-flex align-items-center justify-content-between gap-2 small">
          <span className="d-flex align-items-center gap-2">
            <AlertTriangle size={16} />
            {error}
          </span>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onReload}>
            Retry
          </button>
        </div>
      )}

      {/* Filter & Store Rollup Table */}
      <div className="mp-panel">
        <div className="mp-panel-header">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <select
              className="form-select form-select-sm"
              style={{ width: 132 }}
              value={month}
              onChange={(e) => onChangeMonth(Number(e.target.value))}
              aria-label="Select month"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              className="form-select form-select-sm"
              style={{ width: 92 }}
              value={year}
              onChange={(e) => onChangeYear(Number(e.target.value))}
              aria-label="Select year"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <div className="position-relative">
              <Search
                size={14}
                className="position-absolute top-50 translate-middle-y text-secondary"
                style={{ left: 10 }}
              />
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ paddingLeft: 30, width: 210 }}
                placeholder="Filter store or code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {tierCodes.length > 1 && (
              <select
                className="form-select form-select-sm"
                style={{ width: 'auto', minWidth: 120 }}
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value)}
                aria-label="Filter wage tier"
              >
                <option value="ALL">All Tiers</option>
                {tierCodes.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            )}

            <div className="btn-group btn-group-sm" role="group" aria-label="Quick status filter">
              {(
                [
                  ['all', 'All'],
                  ['alerts', 'Alerts'],
                  ['vacancies', 'Vacancies'],
                  ['over_cs', 'Over CS%'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`btn ${
                    filterMode === key ? 'btn-primary' : 'btn-outline-secondary'
                  }`}
                  onClick={() => setFilterMode(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={onReload}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
              onClick={() => data && exportOverviewToExcel(data)}
              disabled={!data || data.stores.length === 0}
            >
              <FileSpreadsheet size={14} />
              Export Excel
            </button>
          </div>
        </div>

        <div className="mp-table-wrap">
          <table className="mp-table">
            <thead>
              <tr>
                <th className="mp-sticky-col">Store</th>
                <th>Tier</th>
                <th className="mp-num">Plantilla</th>
                <th className="mp-num">Existing</th>
                <th className="mp-num">Gap</th>
                <th className="mp-num">Monthly Cost (Exist.)</th>
                <th className="mp-num">Matched Sales</th>
                <th className="mp-num">MTD CS %</th>
                <th className="mp-num">Target</th>
                <th>Encoding</th>
                <th>Flags</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={12} className="text-center py-5 text-secondary">
                    <span className="spinner-border spinner-border-sm me-2" />
                    Loading store manpower rollup...
                  </td>
                </tr>
              ) : filteredStores.length === 0 ? (
                <tr>
                  <td colSpan={12} className="text-center py-5 text-secondary">
                    No stores match your current filter.
                  </td>
                </tr>
              ) : (
                filteredStores.map((row) => (
                  <tr key={row.locationName}>
                    <td className="mp-sticky-col">
                      <div className="fw-semibold">{row.locationName}</div>
                      <div className="text-secondary" style={{ fontSize: '0.72rem' }}>
                        {row.orgLocationRef}
                      </div>
                    </td>
                    <td>
                      <span className="mp-pill mp-pill-tier">{row.tierCode}</span>
                    </td>
                    <td className="mp-num">{row.plantillaHc}</td>
                    <td className="mp-num">{row.existingHc}</td>
                    <td className="mp-num">
                      {row.headcountGap === 0 ? (
                        <span className="text-secondary">0</span>
                      ) : row.headcountGap < 0 ? (
                        <span className="mp-pill mp-pill-warn">{row.headcountGap}</span>
                      ) : (
                        <span className="mp-pill mp-pill-breach">+{row.headcountGap}</span>
                      )}
                    </td>
                    <td className="mp-num">
                      <div>{formatPhp(row.existingMonthlyCost)}</div>
                      <div className="text-secondary" style={{ fontSize: '0.7rem' }}>
                        Pl: {formatPhp(row.plantillaMonthlyCost)}
                      </div>
                    </td>
                    <td className="mp-num">
                      {row.matchedNetSales > 0 ? formatPhp(row.matchedNetSales) : '—'}
                    </td>
                    <td className="mp-num">
                      <span className={csPillClass(row.mtdCsStatus)}>
                        {formatPct(row.mtdCsPct)}
                      </span>
                    </td>
                    <td className="mp-num text-secondary">{formatPct(row.targetCsPct)}</td>
                    <td className="mp-num text-start">
                      {row.totalSalesDays > 0 ? (
                        <span
                          className={
                            row.unencodedSalesDays > 0
                              ? 'mp-pill mp-pill-breach'
                              : 'mp-pill mp-pill-ok'
                          }
                        >
                          {row.encodedSalesDays}/{row.totalSalesDays} days
                        </span>
                      ) : (
                        <span className="text-secondary small">No POS sales</span>
                      )}
                    </td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        {row.unencodedSalesDays > 0 && (
                          <span className="mp-pill mp-pill-breach">
                            {row.unencodedSalesDays} missing
                          </span>
                        )}
                        {row.exceedsPlantillaCells > 0 && (
                          <span className="mp-pill mp-pill-warn">
                            {row.exceedsPlantillaCells} &gt; plantilla
                          </span>
                        )}
                        {row.unencodedSalesDays === 0 && row.exceedsPlantillaCells === 0 && (
                          <span className="text-secondary small">—</span>
                        )}
                      </div>
                    </td>
                    <td className="text-end text-nowrap">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary me-1"
                        title="Open Store Plantilla"
                        onClick={() => onOpenStore(row.locationName, 'plantilla')}
                      >
                        <Users size={13} className="me-1" />
                        Plantilla
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        title="Open Daily Man-Hours Budget"
                        onClick={() => onOpenStore(row.locationName, 'daily')}
                      >
                        <CalendarDays size={13} className="me-1" />
                        Daily
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {data && filteredStores.length > 0 && (
              <tfoot>
                <tr>
                  <td className="mp-sticky-col">
                    Total ({filteredStores.length} stores)
                  </td>
                  <td />
                  <td className="mp-num">
                    {filteredStores.reduce((s, r) => s + r.plantillaHc, 0)}
                  </td>
                  <td className="mp-num">
                    {filteredStores.reduce((s, r) => s + r.existingHc, 0)}
                  </td>
                  <td className="mp-num">
                    {filteredStores.reduce((s, r) => s + r.headcountGap, 0)}
                  </td>
                  <td className="mp-num">
                    {formatPhp(filteredStores.reduce((s, r) => s + r.existingMonthlyCost, 0))}
                  </td>
                  <td className="mp-num">
                    {formatPhp(filteredStores.reduce((s, r) => s + r.matchedNetSales, 0))}
                  </td>
                  <td className="mp-num">
                    {(() => {
                      const cs = filteredStores.reduce((s, r) => s + r.matchedCsPhp, 0);
                      const sales = filteredStores.reduce((s, r) => s + r.matchedNetSales, 0);
                      return formatPct(sales > 0 ? cs / sales : null);
                    })()}
                  </td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
