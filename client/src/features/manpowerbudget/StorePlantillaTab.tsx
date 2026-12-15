import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  StoreSearchSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';
import {
  evaluateClientCsStatus,
  fetchStorePlantilla,
  formatPct,
  formatPhp,
  round2,
  saveStorePlantillaApi,
  type CsStatus,
  type StorePlantillaResponse,
} from './manpowerBudgetApi';
import { exportPlantillaToExcel } from './manpowerExport';

interface StorePlantillaTabProps {
  token: string;
  stores: StoreSearchOption[];
  selectedStore: string;
  onSelectStore: (locationName: string) => void;
  year: number;
  onChangeYear: (year: number) => void;
  canEdit: boolean;
  onSaved?: () => void;
}

interface EditablePlantillaDraft {
  positionCode: string;
  plantillaCount: number;
  existingCount: number;
  remarks: string;
}

function csPillClass(status: CsStatus): string {
  if (status === 'OK') return 'mp-pill mp-pill-ok';
  if (status === 'WARNING') return 'mp-pill mp-pill-warn';
  if (status === 'BREACH') return 'mp-pill mp-pill-breach';
  return 'mp-pill mp-pill-neutral';
}

export function StorePlantillaTab({
  token,
  stores,
  selectedStore,
  onSelectStore,
  year,
  onChangeYear,
  canEdit,
  onSaved,
}: StorePlantillaTabProps) {
  const [data, setData] = useState<StorePlantillaResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, EditablePlantillaDraft>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return [current - 2, current - 1, current, current + 1];
  }, []);

  async function loadPlantilla() {
    if (!selectedStore) return;
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetchStorePlantilla(token, selectedStore, year);
      setData(res);
      const nextDrafts: Record<string, EditablePlantillaDraft> = {};
      for (const r of res.rows) {
        nextDrafts[r.positionCode] = {
          positionCode: r.positionCode,
          plantillaCount: r.plantillaCount,
          existingCount: r.existingCount,
          remarks: r.remarks,
        };
      }
      setDrafts(nextDrafts);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load store Plantilla.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPlantilla();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStore, year, token]);

  function updateDraft(
    positionCode: string,
    patch: Partial<EditablePlantillaDraft>
  ) {
    setDrafts((prev) => {
      const current = prev[positionCode] ?? {
        positionCode,
        plantillaCount: 0,
        existingCount: 0,
        remarks: '',
      };
      return {
        ...prev,
        [positionCode]: { ...current, ...patch },
      };
    });
    setDirty(true);
    setSuccessMsg(null);
  }

  const computedRows = useMemo(() => {
    if (!data) return [];
    return data.rows.map((r) => {
      const d = drafts[r.positionCode];
      const plantillaCount = d ? d.plantillaCount : r.plantillaCount;
      const existingCount = d ? d.existingCount : r.existingCount;
      const remarks = d ? d.remarks : r.remarks;
      return {
        ...r,
        plantillaCount,
        existingCount,
        remarks,
        gap: existingCount - plantillaCount,
        plantillaMonthlyCost: round2(plantillaCount * r.monthlyCost),
        existingMonthlyCost: round2(existingCount * r.monthlyCost),
      };
    });
  }, [data, drafts]);

  const computedTotals = useMemo(() => {
    return computedRows.reduce(
      (acc, r) => {
        acc.plantillaCount += r.plantillaCount;
        acc.existingCount += r.existingCount;
        acc.gap += r.gap;
        acc.plantillaMonthlyCost = round2(acc.plantillaMonthlyCost + r.plantillaMonthlyCost);
        acc.existingMonthlyCost = round2(acc.existingMonthlyCost + r.existingMonthlyCost);
        return acc;
      },
      {
        plantillaCount: 0,
        existingCount: 0,
        gap: 0,
        plantillaMonthlyCost: 0,
        existingMonthlyCost: 0,
      }
    );
  }, [computedRows]);

  const computedMonthlyCs = useMemo(() => {
    if (!data) return [];
    return data.monthlyCs.map((m) => {
      const existingCsPct =
        m.actualNetSales > 0 && computedTotals.existingMonthlyCost > 0
          ? computedTotals.existingMonthlyCost / m.actualNetSales
          : null;
      const plantillaCsPct =
        m.actualNetSales > 0 && computedTotals.plantillaMonthlyCost > 0
          ? computedTotals.plantillaMonthlyCost / m.actualNetSales
          : null;
      return {
        ...m,
        existingCsPct,
        existingCsStatus: evaluateClientCsStatus(existingCsPct, data.targetCsPct),
        plantillaCsPct,
      };
    });
  }, [data, computedTotals]);

  async function handleSave() {
    if (!data || !canEdit) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const rowsPayload = computedRows.map((r) => ({
        positionCode: r.positionCode,
        plantillaCount: r.plantillaCount,
        existingCount: r.existingCount,
        remarks: r.remarks,
      }));
      const res = await saveStorePlantillaApi(token, {
        locationName: data.locationName,
        year,
        rows: rowsPayload,
      });
      setData(res.data);
      setDirty(false);
      setSuccessMsg('Store Plantilla saved.');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Plantilla.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="d-flex flex-column gap-3">
      {/* Store Picker & Rate Context Toolbar */}
      <div className="mp-panel">
        <div className="mp-panel-header">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <div style={{ minWidth: 260 }}>
              <StoreSearchSelect
                id="mp-plantilla-store"
                stores={stores}
                value={selectedStore}
                onChange={onSelectStore}
                inputClassName="form-select form-select-sm"
                placeholder="Select store..."
              />
            </div>

            <select
              className="form-select form-select-sm"
              style={{ width: 100 }}
              value={year}
              onChange={(e) => onChangeYear(Number(e.target.value))}
              aria-label="CS% reference year"
              title="Year for Jan–Dec actual POS Net Sales CS% strip"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y} CS%
                </option>
              ))}
            </select>

            {data && (
              <div className="d-flex flex-wrap align-items-center gap-2">
                <span className="mp-pill mp-pill-tier">
                  {data.tierCode} · Eff. {data.effectiveFrom || 'Baseline'}
                </span>
                <span className="mp-pill mp-pill-neutral">
                  {data.workingDaysPerMonth}d / {data.paidHoursPerDay}h paid · Target CS%{' '}
                  {formatPct(data.targetCsPct)}
                </span>
                {data.effectiveTranspoDaily > 0 && (
                  <span className="mp-pill mp-pill-ok">
                    +{formatPhp(data.effectiveTranspoDaily)}/day transpo
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="d-flex align-items-center gap-2">
            {!canEdit && (
              <span className="mp-pill mp-pill-neutral">
                <Lock size={12} /> Read-only
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={() => void loadPlantilla()}
              disabled={loading || !selectedStore}
            >
              <RefreshCw size={14} />
              Reload
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
              disabled={!data}
              onClick={() =>
                data &&
                exportPlantillaToExcel({
                  ...data,
                  rows: computedRows,
                  totals: computedTotals,
                  monthlyCs: computedMonthlyCs,
                })
              }
            >
              <FileSpreadsheet size={14} />
              Export Excel
            </button>
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
                disabled={saving || !dirty || !data}
                onClick={() => void handleSave()}
              >
                <Save size={14} />
                {saving ? 'Saving...' : 'Save Plantilla'}
              </button>
            )}
          </div>
        </div>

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

        {/* 12-Position Plantilla Table */}
        <div className="mp-table-wrap">
          <table className="mp-table">
            <thead>
              <tr>
                <th className="mp-sticky-col">Position</th>
                <th>Basis</th>
                <th className="mp-num">Daily Rate</th>
                <th className="mp-num">Monthly Rate</th>
                <th className="mp-num">Plantilla</th>
                <th className="mp-num">Existing</th>
                <th className="mp-num">Gap</th>
                <th className="mp-num">Plantilla Cost</th>
                <th className="mp-num">Existing Cost</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {!selectedStore ? (
                <tr>
                  <td colSpan={10} className="text-center py-5 text-secondary">
                    Select a store to view or edit its Plantilla.
                  </td>
                </tr>
              ) : loading && !data ? (
                <tr>
                  <td colSpan={10} className="text-center py-5 text-secondary">
                    <span className="spinner-border spinner-border-sm me-2" />
                    Loading store Plantilla...
                  </td>
                </tr>
              ) : (
                computedRows.map((row) => (
                  <tr key={row.positionCode}>
                    <td className="mp-sticky-col">
                      <span className="fw-semibold">{row.positionName}</span>
                      {row.hasPositionOverride && (
                        <span
                          className="mp-pill mp-pill-tier ms-2"
                          title="Uses store-specific rate override"
                        >
                          Override
                        </span>
                      )}
                    </td>
                    <td>
                      <span className="mp-pill mp-pill-neutral">
                        {row.payBasis === 'MONTHLY' ? 'Salaried' : 'Daily'}
                      </span>
                    </td>
                    <td className="mp-num text-secondary">{formatPhp(row.dailyRate)}</td>
                    <td className="mp-num fw-semibold">{formatPhp(row.monthlyCost)}</td>
                    <td className="mp-num">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mp-num-input mp-num-input-sm"
                        disabled={!canEdit}
                        value={row.plantillaCount}
                        aria-label={`${row.positionName} Plantilla`}
                        onChange={(e) =>
                          updateDraft(row.positionCode, {
                            plantillaCount: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                          })
                        }
                      />
                    </td>
                    <td className="mp-num">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mp-num-input mp-num-input-sm"
                        disabled={!canEdit}
                        value={row.existingCount}
                        aria-label={`${row.positionName} Existing Employees`}
                        onChange={(e) =>
                          updateDraft(row.positionCode, {
                            existingCount: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                          })
                        }
                      />
                    </td>
                    <td className="mp-num">
                      {row.gap === 0 ? (
                        <span className="text-secondary">0</span>
                      ) : row.gap < 0 ? (
                        <span className="mp-pill mp-pill-warn">{row.gap}</span>
                      ) : (
                        <span className="mp-pill mp-pill-breach">+{row.gap}</span>
                      )}
                    </td>
                    <td className="mp-num">{formatPhp(row.plantillaMonthlyCost)}</td>
                    <td className="mp-num fw-semibold">{formatPhp(row.existingMonthlyCost)}</td>
                    <td>
                      <input
                        type="text"
                        maxLength={150}
                        className="form-control form-control-sm"
                        style={{ minWidth: 130 }}
                        disabled={!canEdit}
                        placeholder="e.g. 2 trainees"
                        value={row.remarks}
                        onChange={(e) =>
                          updateDraft(row.positionCode, { remarks: e.target.value })
                        }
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
                  <td />
                  <td />
                  <td />
                  <td className="mp-num">{computedTotals.plantillaCount}</td>
                  <td className="mp-num">{computedTotals.existingCount}</td>
                  <td className="mp-num">
                    {computedTotals.gap > 0 ? `+${computedTotals.gap}` : computedTotals.gap}
                  </td>
                  <td className="mp-num">{formatPhp(computedTotals.plantillaMonthlyCost)}</td>
                  <td className="mp-num">{formatPhp(computedTotals.existingMonthlyCost)}</td>
                  <td className="text-secondary small">
                    Var: {formatPhp(computedTotals.existingMonthlyCost - computedTotals.plantillaMonthlyCost)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Jan–Dec Monthly CS% Strip against Actual POS Net Sales */}
      {data && (
        <div className="mp-panel">
          <div className="mp-panel-header py-2">
            <div>
              <h6 className="mb-0 fw-bold">
                {year} Monthly CS % — Existing Plantilla Cost vs. Actual POS Net Sales
              </h6>
              <small className="text-secondary">
                Auto-pulled from pre-aggregated daily sales (shows — when no actual sales exist yet)
              </small>
            </div>
            <span className="mp-pill mp-pill-neutral">
              Target Ceiling: {formatPct(data.targetCsPct)}
            </span>
          </div>
          <div className="mp-month-strip">
            {computedMonthlyCs.map((m) => (
              <div key={m.month} className="mp-month-cell">
                <div className="small fw-bold text-secondary mb-1">{m.label}</div>
                <div className="mb-1">
                  <span className={csPillClass(m.existingCsStatus)}>
                    {formatPct(m.existingCsPct)}
                  </span>
                </div>
                <div className="text-secondary" style={{ fontSize: '0.68rem' }}>
                  {m.actualNetSales > 0
                    ? `₱${(m.actualNetSales / 1_000_000).toFixed(2)}M`
                    : 'No sales'}
                </div>
                {m.plantillaCsPct !== null && (
                  <div className="text-secondary" style={{ fontSize: '0.66rem' }}>
                    Pl: {formatPct(m.plantillaCsPct)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
