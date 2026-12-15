import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Save,
  Unlock,
} from 'lucide-react';
import {
  StoreSearchSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';
import {
  MONTH_OPTIONS,
  evaluateClientCsStatus,
  fetchDailyBudget,
  formatPct,
  formatPhp,
  round2,
  saveDailyBudgetApi,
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
  onSaved?: () => void;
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
  onSaved,
}: DailyManHoursTabProps) {
  const [data, setData] = useState<DailyBudgetResponse | null>(null);
  const [mrDraft, setMrDraft] = useState<Record<string, number>>({});
  const [remarksDraft, setRemarksDraft] = useState<Record<string, string>>({});
  const [gridMode, setGridMode] = useState<GridMode>('compact');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return [current - 2, current - 1, current, current + 1];
  }, []);

  function hydrateDrafts(res: DailyBudgetResponse) {
    const nextMr: Record<string, number> = {};
    const nextRemarks: Record<string, string> = {};
    for (const day of res.days) {
      nextRemarks[day.budgetDate] = day.remarks;
      for (const pos of res.positions) {
        const cell = day.cells[pos.positionCode];
        nextMr[`${day.budgetDate}|${pos.positionCode}`] = cell?.headcountMr ?? 0;
      }
    }
    setMrDraft(nextMr);
    setRemarksDraft(nextRemarks);
    setDirty(false);
  }

  async function loadDaily() {
    if (!selectedStore) return;
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetchDailyBudget(token, selectedStore, year, month);
      setData(res);
      hydrateDrafts(res);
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

  function updateCellMr(budgetDate: string, positionCode: string, value: number) {
    const clean = Math.max(0, Math.floor(Number(value) || 0));
    setMrDraft((prev) => ({ ...prev, [`${budgetDate}|${positionCode}`]: clean }));
    setDirty(true);
    setSuccessMsg(null);
  }

  function updateDayRemark(budgetDate: string, value: string) {
    setRemarksDraft((prev) => ({ ...prev, [budgetDate]: value }));
    setDirty(true);
    setSuccessMsg(null);
  }

  // Live recalculated view using current drafts
  const liveView = useMemo(() => {
    if (!data) return null;
    const targetCsPct = data.summary.targetCsPct;
    const posTotalsMap = new Map<
      string,
      {
        positionCode: string;
        totalMr: number;
        totalMh: number;
        totalCsPhp: number;
        plantillaCount: number;
        existingCount: number;
        isOver26Mandays: boolean;
        isUnderEncodedMandays: boolean;
      }
    >();

    for (const pos of data.positions) {
      const sample = data.days[0]?.cells[pos.positionCode];
      posTotalsMap.set(pos.positionCode, {
        positionCode: pos.positionCode,
        totalMr: 0,
        totalMh: 0,
        totalCsPhp: 0,
        plantillaCount: sample?.plantillaCount ?? 0,
        existingCount: sample?.existingCount ?? 0,
        isOver26Mandays: false,
        isUnderEncodedMandays: false,
      });
    }

    let matchedDaysCsPhp = 0;
    let matchedDaysNetSales = 0;
    let fullMonthScheduledCsPhp = 0;
    let fullMonthMh = 0;
    let totalActualNetSales = 0;
    let encodedSalesDays = 0;
    let totalSalesDays = 0;
    let unencodedSalesDays = 0;
    let exceedsPlantillaCells = 0;

    const days = data.days.map((day) => {
      let dayMr = 0;
      let dayMh = 0;
      let dayCs = 0;
      let dayExceeds = 0;
      const nextCells: DailyBudgetResponse['days'][number]['cells'] = {};

      for (const pos of data.positions) {
        const orig = day.cells[pos.positionCode];
        const headcountMr =
          mrDraft[`${day.budgetDate}|${pos.positionCode}`] ?? orig?.headcountMr ?? 0;
        const shiftHours = orig?.shiftHours ?? 9;
        const dailyRate = orig?.dailyRate ?? 0;
        const manHours = round2(headcountMr * shiftHours);
        const csPhp = round2(headcountMr * dailyRate);
        const plantillaCount = orig?.plantillaCount ?? 0;
        const existingCount = orig?.existingCount ?? 0;
        const exceedsPlantilla =
          headcountMr > 0 &&
          ((plantillaCount > 0 && headcountMr > plantillaCount) ||
            (plantillaCount === 0 && existingCount > 0 && headcountMr > existingCount));

        if (exceedsPlantilla) {
          dayExceeds += 1;
          exceedsPlantillaCells += 1;
        }

        dayMr += headcountMr;
        dayMh = round2(dayMh + manHours);
        dayCs = round2(dayCs + csPhp);

        const pt = posTotalsMap.get(pos.positionCode);
        if (pt) {
          pt.totalMr += headcountMr;
          pt.totalMh = round2(pt.totalMh + manHours);
          pt.totalCsPhp = round2(pt.totalCsPhp + csPhp);
        }

        nextCells[pos.positionCode] = {
          headcountMr,
          shiftHours,
          manHours,
          dailyRate,
          csPhp,
          plantillaCount,
          existingCount,
          exceedsPlantilla,
          sourceApp: orig?.sourceApp ?? null,
        };
      }

      fullMonthScheduledCsPhp = round2(fullMonthScheduledCsPhp + dayCs);
      fullMonthMh = round2(fullMonthMh + dayMh);
      totalActualNetSales = round2(totalActualNetSales + day.actualNetSales);

      const isUnencodedSalesDay = day.actualNetSales > 0 && dayMr === 0;
      if (day.actualNetSales > 0) {
        totalSalesDays += 1;
        if (dayMr > 0) {
          encodedSalesDays += 1;
          matchedDaysCsPhp = round2(matchedDaysCsPhp + dayCs);
          matchedDaysNetSales = round2(matchedDaysNetSales + day.actualNetSales);
        } else {
          unencodedSalesDays += 1;
        }
      }

      const csPct = day.actualNetSales > 0 && dayMr > 0 ? dayCs / day.actualNetSales : null;

      return {
        ...day,
        totalMr: dayMr,
        totalMh: dayMh,
        totalCsPhp: dayCs,
        csPct,
        csStatus: evaluateClientCsStatus(csPct, targetCsPct),
        isUnencodedSalesDay,
        exceedsPlantillaCount: dayExceeds,
        remarks: remarksDraft[day.budgetDate] ?? day.remarks,
        cells: nextCells,
      };
    });

    const today = new Date();
    const monthEnd = new Date(Date.UTC(year, month, 0));
    const isCompletedMonth = monthEnd < new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const positionTotals = data.positions.map((p) => {
      const pt = posTotalsMap.get(p.positionCode)!;
      pt.isOver26Mandays = pt.existingCount > 0 && pt.totalMr > pt.existingCount * 26;
      pt.isUnderEncodedMandays =
        isCompletedMonth && pt.existingCount > 0 && pt.totalMr < pt.existingCount * 20;
      return pt;
    });

    const mtdCsPct = matchedDaysNetSales > 0 ? matchedDaysCsPhp / matchedDaysNetSales : null;

    return {
      positions: data.positions,
      summary: {
        ...data.summary,
        matchedDaysCsPhp,
        matchedDaysNetSales,
        mtdCsPct,
        mtdCsStatus: evaluateClientCsStatus(mtdCsPct, targetCsPct),
        fullMonthScheduledCsPhp,
        fullMonthMh,
        totalActualNetSales,
        encodedSalesDays,
        totalSalesDays,
        unencodedSalesDays,
        exceedsPlantillaCells,
      },
      days,
      positionTotals,
    };
  }, [data, mrDraft, remarksDraft, year, month]);

  const mandayWarnings = useMemo(() => {
    if (!liveView) return [];
    const posMap = new Map(liveView.positions.map((p) => [p.positionCode, p.shortLabel]));
    const warnings: string[] = [];
    for (const pt of liveView.positionTotals) {
      const label = posMap.get(pt.positionCode) ?? pt.positionCode;
      if (pt.isOver26Mandays) {
        warnings.push(`${label}: ${pt.totalMr} man-days > ${pt.existingCount * 26} (Existing × 26)`);
      } else if (pt.isUnderEncodedMandays) {
        warnings.push(`${label}: ${pt.totalMr} man-days < ${pt.existingCount * 20} (possible under-encoding)`);
      }
    }
    return warnings;
  }, [liveView]);

  async function handleSave() {
    if (!liveView || !canEdit) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const entries: Array<{ budgetDate: string; positionCode: string; headcountMr: number }> = [];
      const remarks: Array<{ budgetDate: string; remarks: string }> = [];
      for (const day of liveView.days) {
        remarks.push({ budgetDate: day.budgetDate, remarks: day.remarks });
        for (const pos of liveView.positions) {
          entries.push({
            budgetDate: day.budgetDate,
            positionCode: pos.positionCode,
            headcountMr: day.cells[pos.positionCode]?.headcountMr ?? 0,
          });
        }
      }
      const res = await saveDailyBudgetApi(token, {
        locationName: liveView.summary.locationName,
        year,
        month,
        entries,
        remarks,
      });
      setData(res.data);
      hydrateDrafts(res.data);
      setSuccessMsg('Daily Man-Hours schedule saved.');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save schedule.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDesktopLock(nextLocked: boolean | null) {
    if (!selectedStore || !canEdit) return;
    setSaving(true);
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
      setSaving(false);
    }
  }

  const summary = liveView?.summary;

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

      {/* Main Controls & Grid Panel */}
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
            {canEdit && summary && (
              <div className="btn-group btn-group-sm">
                <button
                  type="button"
                  className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                  disabled={saving}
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
                    disabled={saving}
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
            >
              <RefreshCw size={13} />
            </button>

            <button
              type="button"
              className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
              disabled={!liveView}
              onClick={() => liveView && exportDailyBudgetToExcel(liveView)}
            >
              <FileSpreadsheet size={13} />
              Export
            </button>

            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
                disabled={saving || !dirty || !liveView}
                onClick={() => void handleSave()}
              >
                <Save size={13} />
                {saving ? 'Saving...' : 'Save Schedule'}
              </button>
            )}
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

        {/* Daily Man-Hours Table */}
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
                {liveView?.positions.map((pos) =>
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
              ) : loading && !liveView ? (
                <tr>
                  <td colSpan={20} className="text-center py-5 text-secondary">
                    <span className="spinner-border spinner-border-sm me-2" />
                    Loading daily schedule...
                  </td>
                </tr>
              ) : (
                liveView?.days.map((day) => (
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

                    {liveView.positions.map((pos) => {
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
                              min={0}
                              step={1}
                              className="mp-num-input mp-num-input-sm"
                              disabled={!canEdit}
                              value={mr}
                              aria-label={`Day ${day.dayNum} ${pos.shortLabel} MR`}
                              onChange={(e) =>
                                updateCellMr(day.budgetDate, pos.positionCode, Number(e.target.value))
                              }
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
                              min={0}
                              step={1}
                              className="mp-num-input mp-num-input-sm"
                              disabled={!canEdit}
                              value={mr}
                              aria-label={`Day ${day.dayNum} ${pos.shortLabel} MR`}
                              onChange={(e) =>
                                updateCellMr(day.budgetDate, pos.positionCode, Number(e.target.value))
                              }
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
                        maxLength={250}
                        className="form-control form-control-sm"
                        disabled={!canEdit}
                        value={day.remarks}
                        placeholder="Note..."
                        onChange={(e) => updateDayRemark(day.budgetDate, e.target.value)}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {liveView && (
              <tfoot>
                <tr>
                  <td className="mp-sticky-col">TOTAL</td>
                  <td className="mp-num">{formatPhp(liveView.summary.fullMonthScheduledCsPhp, false)}</td>
                  <td className="mp-num" title="Matched-Days MTD CS%">
                    {formatPct(liveView.summary.mtdCsPct)}
                  </td>
                  <td className="mp-num">{liveView.summary.fullMonthMh}</td>
                  <td className="mp-num">
                    {liveView.summary.totalActualNetSales > 0
                      ? formatPhp(liveView.summary.totalActualNetSales, false)
                      : '—'}
                  </td>
                  {liveView.positionTotals.map((pt) =>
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
                            liveView.summary.totalActualNetSales > 0 && pt.totalCsPhp > 0
                              ? pt.totalCsPhp / liveView.summary.totalActualNetSales
                              : null
                          )}
                        </td>
                      </Fragment>
                    )
                  )}
                  <td colSpan={2} className="text-secondary small">
                    Matched MTD: {formatPct(liveView.summary.mtdCsPct)}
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
