import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Monitor,
  RefreshCw,
  Unlock,
} from 'lucide-react';
import {
  StoreSearchSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';
import {
  MONTH_OPTIONS,
  fetchDailyBudget,
  formatPct,
  formatPhp,
  setMonthLockApi,
  type CsStatus,
  type DailyBudgetResponse,
} from './manpowerBudgetApi';
import { exportDailyBudgetToExcel } from './manpowerExport';

interface DailyManHoursTabProps {
  token: string;
  stores: StoreSearchOption[];
  selectedStore: string;
  onSelectStore: (locationName: string) => void;
  year: number;
  month: number;
  onChangeYear: (year: number) => void;
  onChangeMonth: (month: number) => void;
  canEdit: boolean;
}

type GridMode = 'compact' | 'detailed';

function csPillClass(status: CsStatus): string {
  if (status === 'OK') return 'mp-pill mp-pill-ok';
  if (status === 'WARNING') return 'mp-pill mp-pill-warn';
  if (status === 'BREACH') return 'mp-pill mp-pill-breach';
  return 'mp-pill mp-pill-neutral';
}

export function DailyManHoursTab({
  token,
  stores,
  selectedStore,
  onSelectStore,
  year,
  month,
  onChangeYear,
  onChangeMonth,
  canEdit,
}: DailyManHoursTabProps) {
  const [data, setData] = useState<DailyBudgetResponse | null>(null);
  const [gridMode, setGridMode] = useState<GridMode>('compact');
  const [loading, setLoading] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return [current - 2, current - 1, current, current + 1];
  }, []);

  async function loadDaily() {
    if (!selectedStore) return;
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetchDailyBudget(token, selectedStore, year, month);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Daily Man-Hours Budget.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDaily();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStore, year, month, token]);

  const mandayWarnings = useMemo(() => {
    if (!data) return [];
    const posMap = new Map(data.positions.map((p) => [p.positionCode, p.shortLabel]));
    const warnings: string[] = [];
    for (const pt of data.positionTotals) {
      const label = posMap.get(pt.positionCode) ?? pt.positionCode;
      if (pt.isOver26Mandays) {
        warnings.push(`${label}: ${pt.totalMr} man-days > ${pt.existingCount * 26} (Existing × 26)`);
      } else if (pt.isUnderEncodedMandays) {
        warnings.push(
          `${label}: ${pt.totalMr} man-days < ${pt.existingCount * 20} (possible under-encoding)`
        );
      }
    }
    return warnings;
  }, [data]);

  async function handleToggleDesktopLock(nextLocked: boolean | null) {
    if (!selectedStore || !canEdit) return;
    setLockBusy(true);
    setError(null);
    try {
      const res = await setMonthLockApi(token, {
        locationName: selectedStore,
        year,
        month,
        isLocked: nextLocked,
        reason:
          nextLocked === false
            ? 'Reopened for late Desktop encoding'
            : nextLocked === true
              ? 'Locked early via Web'
              : null,
      });
      setData(res.data);
      setSuccessMsg(
        nextLocked === false
          ? 'Month reopened for Desktop encoding.'
          : nextLocked === true
            ? 'Month locked for Desktop encoding.'
            : 'Desktop lock reset to automatic month-end rule.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Desktop lock.');
    } finally {
      setLockBusy(false);
    }
  }

  const summary = data?.summary;

  return (
    <div className="d-flex flex-column gap-3">
      {/* CS% Integrity Ledger Strip */}
      <div className="mp-ledger-strip">
        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">MTD Matched CS %</div>
          <div className="d-flex align-items-center gap-2">
            <span className="mp-ledger-value">
              {summary ? formatPct(summary.mtdCsPct) : '—'}
            </span>
            {summary && (
              <span className={csPillClass(summary.mtdCsStatus)}>{summary.mtdCsStatus}</span>
            )}
          </div>
          <div className="mp-ledger-sub">
            {summary
              ? `Target ≤ ${formatPct(summary.targetCsPct)} · Matched ${formatPhp(summary.matchedDaysCsPhp)} ÷ ${formatPhp(summary.matchedDaysNetSales)}`
              : 'Matched days with both POS sales & MR'}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Encoding Completeness</div>
          <div className="mp-ledger-value">
            {summary
              ? summary.totalSalesDays > 0
                ? `${summary.encodedSalesDays} / ${summary.totalSalesDays} days`
                : 'No POS sales'
              : '—'}
          </div>
          <div className="mp-ledger-sub">
            {summary ? (
              summary.unencodedSalesDays > 0 ? (
                <span className="text-danger fw-semibold">
                  {summary.unencodedSalesDays} sales day(s) missing MR encoding
                </span>
              ) : (
                'All POS sales days have MR encoded'
              )
            ) : (
              'Checking sales days...'
            )}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Full-Month Scheduled Labor</div>
          <div className="mp-ledger-value">
            {summary ? formatPhp(summary.fullMonthScheduledCsPhp) : '—'}
          </div>
          <div className="mp-ledger-sub">
            {summary
              ? `${summary.fullMonthMh.toLocaleString()} MH · Actual Sales: ${formatPhp(summary.totalActualNetSales)}`
              : 'Total scheduled cost & man-hours'}
          </div>
        </div>

        <div className="mp-ledger-cell">
          <div className="mp-ledger-label">Desktop Lock & Sanity Checks</div>
          <div className="d-flex align-items-center gap-2 mt-1">
            {summary && (
              <span
                className={
                  summary.isLockedForDesktop ? 'mp-pill mp-pill-warn' : 'mp-pill mp-pill-ok'
                }
              >
                {summary.isLockedForDesktop ? (
                  <>
                    <Lock size={12} /> Desktop Locked
                  </>
                ) : (
                  <>
                    <Unlock size={12} /> Desktop Open
                  </>
                )}
              </span>
            )}
          </div>
          <div className="mp-ledger-sub">
            {summary
              ? `${summary.exceedsPlantillaCells} cells > plantilla · ${mandayWarnings.length} man-day alerts`
              : 'Checking lock state...'}
          </div>
        </div>
      </div>

      {/* Main Controls & Read-Only Grid Panel */}
      <div className="mp-panel">
        <div className="mp-panel-header">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <div style={{ minWidth: 250 }}>
              <StoreSearchSelect
                id="mp-daily-store"
                stores={stores}
                value={selectedStore}
                onChange={onSelectStore}
                inputClassName="form-select form-select-sm"
                placeholder="Select store..."
              />
            </div>

            <select
              className="form-select form-select-sm"
              style={{ width: 130 }}
              value={month}
              onChange={(e) => onChangeMonth(Number(e.target.value))}
              aria-label="Select budget month"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              className="form-select form-select-sm"
              style={{ width: 88 }}
              value={year}
              onChange={(e) => onChangeYear(Number(e.target.value))}
              aria-label="Select budget year"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <div className="btn-group btn-group-sm" role="group" aria-label="Grid layout mode">
              <button
                type="button"
                className={`btn ${
                  gridMode === 'compact' ? 'btn-primary' : 'btn-outline-secondary'
                }`}
                onClick={() => setGridMode('compact')}
              >
                Compact MR
              </button>
              <button
                type="button"
                className={`btn ${
                  gridMode === 'detailed' ? 'btn-primary' : 'btn-outline-secondary'
                }`}
                onClick={() => setGridMode('detailed')}
              >
                Full Breakdown
              </button>
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <span
              className="mp-pill mp-pill-neutral"
              title="Daily Man-Hours (MR) is encoded exclusively in oracle-reporting-tool-desktop."
            >
              <Monitor size={12} /> Desktop Encoded · Read-only
            </span>

            {canEdit && summary && (
              <div className="btn-group btn-group-sm">
                <button
                  type="button"
                  className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                  disabled={lockBusy}
                  onClick={() => void handleToggleDesktopLock(!summary.isLockedForDesktop)}
                  title="Toggle whether oracle-reporting-tool-desktop can encode this month"
                >
                  {summary.isLockedForDesktop ? <Unlock size={13} /> : <Lock size={13} />}
                  {summary.isLockedForDesktop ? 'Reopen Desktop' : 'Lock Desktop'}
                </button>
                {summary.lockOverride !== null && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    disabled={lockBusy}
                    onClick={() => void handleToggleDesktopLock(null)}
                    title="Revert to automatic month-end lock rule"
                  >
                    Auto
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={() => void loadDaily()}
              disabled={loading || !selectedStore}
              title="Refresh Daily Man-Hours"
            >
              <RefreshCw size={13} />
            </button>

            <button
              type="button"
              className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
              disabled={!data}
              onClick={() => data && exportDailyBudgetToExcel(data)}
            >
              <FileSpreadsheet size={13} />
              Export
            </button>
          </div>
        </div>

        {/* Alerts & Sanity Warnings */}
        {error && (
          <div className="alert alert-danger m-3 mb-0 py-2 px-3 small d-flex align-items-center gap-2">
            <AlertTriangle size={15} />
            {error}
          </div>
        )}
        {successMsg && (
          <div className="alert alert-success m-3 mb-0 py-2 px-3 small d-flex align-items-center gap-2">
            <CheckCircle2 size={15} />
            {successMsg}
          </div>
        )}
        {mandayWarnings.length > 0 && (
          <div className="alert alert-warning m-3 mb-0 py-2 px-3 small">
            <div className="fw-semibold d-flex align-items-center gap-1 mb-1">
              <AlertTriangle size={14} />
              26-Day Man-Day Sanity Warnings
            </div>
            <div className="d-flex flex-wrap gap-2">
              {mandayWarnings.map((w) => (
                <span key={w} className="mp-pill mp-pill-warn">
                  {w}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Daily Man-Hours Table (Read-Only — Encoded via Desktop) */}
        <div className="mp-table-wrap">
          <table className="mp-table">
            <thead>
              <tr>
                <th className="mp-sticky-col" style={{ minWidth: 96 }}>
                  Day
                </th>
                <th className="mp-num">Total CS</th>
                <th className="mp-num">CS %</th>
                <th className="mp-num">MH</th>
                <th className="mp-num">Actual Sales</th>
                {data?.positions.map((pos) =>
                  gridMode === 'compact' ? (
                    <th key={pos.positionCode} className="mp-num" title={pos.positionName}>
                      {pos.shortLabel}
                    </th>
                  ) : (
                    <Fragment key={pos.positionCode}>
                      <th className="mp-num">{pos.shortLabel} MR</th>
                      <th className="mp-num">{pos.shortLabel} MH</th>
                      <th className="mp-num">{pos.shortLabel} CS</th>
                      <th className="mp-num">{pos.shortLabel} %</th>
                    </Fragment>
                  )
                )}
                <th>Src</th>
                <th style={{ minWidth: 140 }}>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {!selectedStore ? (
                <tr>
                  <td colSpan={20} className="text-center py-5 text-secondary">
                    Select a store to view its Daily Man-Hours Budget.
                  </td>
                </tr>
              ) : loading && !data ? (
                <tr>
                  <td colSpan={20} className="text-center py-5 text-secondary">
                    <span className="spinner-border spinner-border-sm me-2" />
                    Loading daily schedule...
                  </td>
                </tr>
              ) : (
                data?.days.map((day) => (
                  <tr
                    key={day.budgetDate}
                    className={day.isUnencodedSalesDay ? 'mp-row-unencoded' : undefined}
                  >
                    <td className="mp-sticky-col">
                      <div className="d-flex align-items-center justify-content-between gap-1">
                        <span className="fw-semibold">
                          {String(day.dayNum).padStart(2, '0')}
                        </span>
                        <span className="text-secondary" style={{ fontSize: '0.7rem' }}>
                          {new Date(`${day.budgetDate}T00:00:00`).toLocaleDateString('en-US', {
                            weekday: 'short',
                          })}
                        </span>
                      </div>
                      {day.isUnencodedSalesDay && (
                        <div className="text-danger fw-semibold" style={{ fontSize: '0.66rem' }}>
                          Missing MR
                        </div>
                      )}
                    </td>
                    <td className="mp-num fw-semibold">{formatPhp(day.totalCsPhp, false)}</td>
                    <td className="mp-num">
                      <span className={csPillClass(day.csStatus)}>
                        {formatPct(day.csPct)}
                      </span>
                    </td>
                    <td className="mp-num text-secondary">{day.totalMh}</td>
                    <td className="mp-num">
                      {day.actualNetSales > 0 ? formatPhp(day.actualNetSales, false) : '—'}
                    </td>

                    {data.positions.map((pos) => {
                      const cell = day.cells[pos.positionCode];
                      const mr = cell?.headcountMr ?? 0;
                      const cellCsPct =
                        day.actualNetSales > 0 && (cell?.csPhp ?? 0) > 0
                          ? (cell?.csPhp ?? 0) / day.actualNetSales
                          : null;

                      if (gridMode === 'compact') {
                        return (
                          <td
                            key={pos.positionCode}
                            className={`mp-num ${cell?.exceedsPlantilla ? 'mp-cell-exceeds' : ''}`}
                            title={
                              cell?.exceedsPlantilla
                                ? `Exceeds Plantilla (${cell.plantillaCount})`
                                : `${pos.positionName}: ₱${(cell?.dailyRate ?? 0).toFixed(2)}/day`
                            }
                          >
                            <input
                              type="number"
                              className="mp-num-input mp-num-input-sm"
                              readOnly
                              value={mr}
                              aria-label={`Day ${day.dayNum} ${pos.shortLabel} MR (read-only)`}
                            />
                          </td>
                        );
                      }

                      return (
                        <Fragment key={pos.positionCode}>
                          <td
                            className={`mp-num ${cell?.exceedsPlantilla ? 'mp-cell-exceeds' : ''}`}
                          >
                            <input
                              type="number"
                              className="mp-num-input mp-num-input-sm"
                              readOnly
                              value={mr}
                              aria-label={`Day ${day.dayNum} ${pos.shortLabel} MR (read-only)`}
                            />
                          </td>
                          <td className="mp-num text-secondary">{cell?.manHours ?? 0}</td>
                          <td className="mp-num">{formatPhp(cell?.csPhp ?? 0, false)}</td>
                          <td className="mp-num text-secondary">{formatPct(cellCsPct)}</td>
                        </Fragment>
                      );
                    })}

                    <td>
                      {day.primarySourceApp ? (
                        <span className="mp-pill mp-pill-neutral">
                          {day.primarySourceApp === 'desktop' ? 'Desktop' : 'Web'}
                        </span>
                      ) : (
                        <span className="text-secondary small">—</span>
                      )}
                    </td>
                    <td>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        readOnly
                        value={day.remarks}
                        placeholder="—"
                        aria-label={`Day ${day.dayNum} remarks (read-only)`}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {data && (
              <tfoot>
                <tr>
                  <td className="mp-sticky-col">TOTAL</td>
                  <td className="mp-num">{formatPhp(data.summary.fullMonthScheduledCsPhp, false)}</td>
                  <td className="mp-num" title="Matched-Days MTD CS%">
                    {formatPct(data.summary.mtdCsPct)}
                  </td>
                  <td className="mp-num">{data.summary.fullMonthMh}</td>
                  <td className="mp-num">
                    {data.summary.totalActualNetSales > 0
                      ? formatPhp(data.summary.totalActualNetSales, false)
                      : '—'}
                  </td>
                  {data.positionTotals.map((pt) =>
                    gridMode === 'compact' ? (
                      <td
                        key={pt.positionCode}
                        className={`mp-num ${
                          pt.isOver26Mandays || pt.isUnderEncodedMandays ? 'mp-cell-exceeds' : ''
                        }`}
                        title={`Total MR: ${pt.totalMr} | MH: ${pt.totalMh} | Cost: ${formatPhp(pt.totalCsPhp)}`}
                      >
                        {pt.totalMr}
                      </td>
                    ) : (
                      <Fragment key={pt.positionCode}>
                        <td className="mp-num">{pt.totalMr}</td>
                        <td className="mp-num">{pt.totalMh}</td>
                        <td className="mp-num">{formatPhp(pt.totalCsPhp, false)}</td>
                        <td className="mp-num">
                          {formatPct(
                            data.summary.totalActualNetSales > 0 && pt.totalCsPhp > 0
                              ? pt.totalCsPhp / data.summary.totalActualNetSales
                              : null
                          )}
                        </td>
                      </Fragment>
                    )
                  )}
                  <td colSpan={2} className="text-secondary small">
                    Matched MTD: {formatPct(data.summary.mtdCsPct)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
