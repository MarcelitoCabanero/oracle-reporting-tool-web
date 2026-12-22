import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
} from 'lucide-react';
import {
  computeLiveRateLine,
  fetchRateCards,
  formatPct,
  formatPhp,
  saveRateVersionApi,
  saveStoreConfigApi,
  saveWageTierApi,
  type RateCardsResponse,
  type RateVersionLine,
  type StoreRateConfig,
  type WageTier,
} from './manpowerBudgetApi';
import { exportRateCardToExcel } from './manpowerExport';

interface RateCardTabProps {
  token: string;
  canEdit: boolean;
  onUpdated?: () => void;
}

interface EditableVersionState {
  versionId: number | null;
  tierId: number;
  effectiveFrom: string;
  workingDaysPerMonth: number;
  paidHoursPerDay: number;
  shiftHours: number;
  benefitsPct: number;
  agencyScPct: number;
  defaultTranspoDaily: number;
  notes: string;
  lines: RateVersionLine[];
}

type TierModalState =
  | { open: false }
  | {
      open: true;
      mode: 'add' | 'edit';
      tierId: number | null;
      tierCode: string;
      tierName: string;
      description: string;
      cloneFromTierId: string; // '' = start blank, or tierId string
    };

type EffectiveDateModalState =
  | { open: false }
  | {
      open: true;
      effectiveFrom: string;
      cloneFromVersionId: string; // '' = start blank, or versionId string
      notes: string;
    };

function normalizeTierCodePreview(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
}

export function RateCardTab({ token, canEdit, onUpdated }: RateCardTabProps) {
  const [data, setData] = useState<RateCardsResponse | null>(null);
  const [selectedTierId, setSelectedTierId] = useState<number | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [draftVersion, setDraftVersion] = useState<EditableVersionState | null>(null);
  const [versionDirty, setVersionDirty] = useState(false);

  // Modal states
  const [tierModal, setTierModal] = useState<TierModalState>({ open: false });
  const [effModal, setEffModal] = useState<EffectiveDateModalState>({ open: false });
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Store config editing
  const [storeSearch, setStoreSearch] = useState('');
  const [savingStoreName, setSavingStoreName] = useState<string | null>(null);
  const [storeDrafts, setStoreDrafts] = useState<
    Record<
      string,
      { tierId: number; transpoStr: string; targetCsPctInput: number; dirty: boolean }
    >
  >({});

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  function selectVersionIntoDraft(
    res: RateCardsResponse,
    tierId: number,
    preferredVersionId?: number | null
  ) {
    const tierVersions = res.versions.filter((v) => v.tierId === tierId);
    const chosen =
      (preferredVersionId
        ? tierVersions.find((v) => v.versionId === preferredVersionId)
        : null) ??
      tierVersions[0] ??
      null;

    setSelectedTierId(tierId);
    if (chosen) {
      setSelectedVersionId(chosen.versionId);
      setDraftVersion({
        versionId: chosen.versionId,
        tierId: chosen.tierId,
        effectiveFrom: chosen.effectiveFrom,
        workingDaysPerMonth: chosen.workingDaysPerMonth,
        paidHoursPerDay: chosen.paidHoursPerDay,
        shiftHours: chosen.shiftHours,
        benefitsPct: chosen.benefitsPct,
        agencyScPct: chosen.agencyScPct,
        defaultTranspoDaily: chosen.defaultTranspoDaily,
        notes: chosen.notes,
        lines: chosen.lines.map((l) => ({ ...l })),
      });
    } else {
      setSelectedVersionId(null);
      setDraftVersion({
        versionId: null,
        tierId,
        effectiveFrom: new Date().toISOString().slice(0, 10),
        workingDaysPerMonth: 26,
        paidHoursPerDay: 8,
        shiftHours: 9,
        benefitsPct: 0.14,
        agencyScPct: 0.1,
        defaultTranspoDaily: 0,
        notes: '',
        lines: res.positions.map((p) => ({
          positionCode: p.positionCode,
          positionName: p.positionName,
          shortLabel: p.shortLabel,
          payBasis: p.payBasis,
          sortOrder: p.sortOrder,
          basicRate: 0,
          positionPremium: 0,
          monthlyAllowance: 0,
          effectiveTranspoDaily: 0,
          applyAgencySc: Boolean(p.defaultApplyAgencySc),
          benefitsAmount: 0,
          agencyScAmount: 0,
          dailyRate: 0,
          hourlyRate: 0,
          monthlyCost: 0,
        })),
      });
    }
    setVersionDirty(false);
  }

  async function loadRateCards(
    preserveTierId?: number | null,
    preserveVersionId?: number | null
  ) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchRateCards(token);
      setData(res);

      const nextTierId =
        preserveTierId ?? selectedTierId ?? res.tiers[0]?.tierId ?? null;
      if (nextTierId !== null) {
        selectVersionIntoDraft(res, nextTierId, preserveVersionId);
      }

      const nextStoreDrafts: Record<
        string,
        { tierId: number; transpoStr: string; targetCsPctInput: number; dirty: boolean }
      > = {};
      for (const sc of res.storeConfigs) {
        nextStoreDrafts[sc.locationName] = {
          tierId: sc.tierId,
          transpoStr:
            sc.transpoAllowanceDaily !== null ? String(sc.transpoAllowanceDaily) : '',
          targetCsPctInput: Number((sc.targetCsPct * 100).toFixed(2)),
          dirty: false,
        };
      }
      setStoreDrafts(nextStoreDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Rate Cards.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRateCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const tierVersions = useMemo(() => {
    if (!data || selectedTierId === null) return [];
    return data.versions.filter((v) => v.tierId === selectedTierId);
  }, [data, selectedTierId]);

  const activeTier: WageTier | null = useMemo(
    () => data?.tiers.find((t) => t.tierId === selectedTierId) ?? null,
    [data, selectedTierId]
  );

  const computedLines = useMemo(() => {
    if (!draftVersion) return [];
    const params = {
      workingDaysPerMonth: draftVersion.workingDaysPerMonth,
      paidHoursPerDay: draftVersion.paidHoursPerDay,
      benefitsPct: draftVersion.benefitsPct,
      agencyScPct: draftVersion.agencyScPct,
      defaultTranspoDaily: draftVersion.defaultTranspoDaily,
    };
    return draftVersion.lines.map((l) => {
      const calc = computeLiveRateLine(
        l.payBasis,
        l.basicRate,
        l.positionPremium,
        l.monthlyAllowance,
        l.applyAgencySc,
        params
      );
      return {
        ...l,
        effectiveTranspoDaily: l.payBasis === 'DAILY' ? draftVersion.defaultTranspoDaily : 0,
        ...calc,
      };
    });
  }, [draftVersion]);

  const salariedLines = useMemo(
    () => computedLines.filter((l) => l.payBasis === 'MONTHLY'),
    [computedLines]
  );
  const dailyLines = useMemo(
    () => computedLines.filter((l) => l.payBasis === 'DAILY'),
    [computedLines]
  );

  function updateDraftHeader(patch: Partial<EditableVersionState>) {
    setDraftVersion((prev) => (prev ? { ...prev, ...patch } : prev));
    setVersionDirty(true);
    setSuccessMsg(null);
  }

  function updateLine(positionCode: string, patch: Partial<RateVersionLine>) {
    setDraftVersion((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        lines: prev.lines.map((l) =>
          l.positionCode === positionCode ? { ...l, ...patch } : l
        ),
      };
    });
    setVersionDirty(true);
    setSuccessMsg(null);
  }

  /* ---------- Modal Openers & Submit Handlers ---------- */

  function openAddTierModal() {
    setModalError(null);
    setTierModal({
      open: true,
      mode: 'add',
      tierId: null,
      tierCode: '',
      tierName: '',
      description: '',
      cloneFromTierId: selectedTierId ? String(selectedTierId) : '',
    });
  }

  function openEditTierModal() {
    if (!activeTier) return;
    setModalError(null);
    setTierModal({
      open: true,
      mode: 'edit',
      tierId: activeTier.tierId,
      tierCode: activeTier.tierCode,
      tierName: activeTier.tierName,
      description: activeTier.description,
      cloneFromTierId: '',
    });
  }

  function openNewEffectiveDateModal() {
    if (!activeTier) return;
    setModalError(null);
    setEffModal({
      open: true,
      effectiveFrom: new Date().toISOString().slice(0, 10),
      cloneFromVersionId: selectedVersionId ? String(selectedVersionId) : '',
      notes: '',
    });
  }

  async function handleSubmitTierModal() {
    if (!tierModal.open || !canEdit) return;
    const cleanCode = normalizeTierCodePreview(tierModal.tierCode);
    const cleanName = tierModal.tierName.trim();
    if (!cleanCode || !cleanName) {
      setModalError('Tier Code and Tier Name are required.');
      return;
    }

    setModalBusy(true);
    setModalError(null);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await saveWageTierApi(token, {
        tierId: tierModal.mode === 'edit' ? tierModal.tierId : null,
        tierCode: cleanCode,
        tierName: cleanName,
        description: tierModal.description.trim(),
      });

      let createdVersionId: number | null =
        tierModal.mode === 'edit' ? selectedVersionId : null;

      // For a newly added tier, optionally seed its initial effective-dated rate card
      if (tierModal.mode === 'add' && data) {
        const sourceTierId = tierModal.cloneFromTierId
          ? Number(tierModal.cloneFromTierId)
          : null;
        const sourceVersion = sourceTierId
          ? data.versions.find((v) => v.tierId === sourceTierId) ?? null
          : null;

        const seedRes = await saveRateVersionApi(token, {
          versionId: null,
          tierId: res.tierId,
          effectiveFrom: new Date().toISOString().slice(0, 10),
          workingDaysPerMonth: sourceVersion?.workingDaysPerMonth ?? 26,
          paidHoursPerDay: sourceVersion?.paidHoursPerDay ?? 8,
          shiftHours: sourceVersion?.shiftHours ?? 9,
          benefitsPct: sourceVersion?.benefitsPct ?? 0.14,
          agencyScPct: sourceVersion?.agencyScPct ?? 0.1,
          defaultTranspoDaily: sourceVersion?.defaultTranspoDaily ?? 0,
          notes: sourceVersion
            ? `Initial rates copied from ${
                data.tiers.find((t) => t.tierId === sourceTierId)?.tierCode ?? 'existing tier'
              }`
            : 'Initial baseline rates',
          lines: sourceVersion
            ? sourceVersion.lines.map((l) => ({
                positionCode: l.positionCode,
                basicRate: l.basicRate,
                positionPremium: l.positionPremium,
                monthlyAllowance: l.monthlyAllowance,
                applyAgencySc: l.applyAgencySc,
              }))
            : data.positions.map((p) => ({
                positionCode: p.positionCode,
                basicRate: 0,
                positionPremium: 0,
                monthlyAllowance: 0,
                applyAgencySc: Boolean(p.defaultApplyAgencySc),
              })),
        });
        createdVersionId = seedRes.versionId;
      }

      setTierModal({ open: false });
      await loadRateCards(res.tierId, createdVersionId);
      setSuccessMsg(
        tierModal.mode === 'edit'
          ? `Updated Wage Tier "${cleanCode} — ${cleanName}".`
          : `Created Wage Tier "${cleanCode} — ${cleanName}". Review its rates below and click Save Rate Card if needed.`
      );
      onUpdated?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save Wage Tier.');
    } finally {
      setModalBusy(false);
    }
  }

  async function handleSubmitEffectiveDateModal() {
    if (!effModal.open || !canEdit || !activeTier || !data) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effModal.effectiveFrom)) {
      setModalError('Please choose a valid Effective From date.');
      return;
    }

    setModalBusy(true);
    setModalError(null);
    setError(null);
    setSuccessMsg(null);
    try {
      const sourceVersionId = effModal.cloneFromVersionId
        ? Number(effModal.cloneFromVersionId)
        : null;
      const sourceVersion = sourceVersionId
        ? data.versions.find((v) => v.versionId === sourceVersionId) ?? null
        : null;

      const res = await saveRateVersionApi(token, {
        versionId: null,
        tierId: activeTier.tierId,
        effectiveFrom: effModal.effectiveFrom,
        workingDaysPerMonth: sourceVersion?.workingDaysPerMonth ?? 26,
        paidHoursPerDay: sourceVersion?.paidHoursPerDay ?? 8,
        shiftHours: sourceVersion?.shiftHours ?? 9,
        benefitsPct: sourceVersion?.benefitsPct ?? 0.14,
        agencyScPct: sourceVersion?.agencyScPct ?? 0.1,
        defaultTranspoDaily: sourceVersion?.defaultTranspoDaily ?? 0,
        notes: effModal.notes.trim(),
        lines: sourceVersion
          ? sourceVersion.lines.map((l) => ({
              positionCode: l.positionCode,
              basicRate: l.basicRate,
              positionPremium: l.positionPremium,
              monthlyAllowance: l.monthlyAllowance,
              applyAgencySc: l.applyAgencySc,
            }))
          : data.positions.map((p) => ({
              positionCode: p.positionCode,
              basicRate: 0,
              positionPremium: 0,
              monthlyAllowance: 0,
              applyAgencySc: Boolean(p.defaultApplyAgencySc),
            })),
      });

      setEffModal({ open: false });
      await loadRateCards(activeTier.tierId, res.versionId);
      setSuccessMsg(
        `Created new Rate Card for ${activeTier.tierCode} effective ${effModal.effectiveFrom}. Adjust any changed rates below and click Save Rate Card.`
      );
      onUpdated?.();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Failed to create new effective-dated Rate Card.'
      );
    } finally {
      setModalBusy(false);
    }
  }

  async function handleSaveVersion() {
    if (!draftVersion || !canEdit) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await saveRateVersionApi(token, {
        versionId: draftVersion.versionId,
        tierId: draftVersion.tierId,
        effectiveFrom: draftVersion.effectiveFrom,
        workingDaysPerMonth: draftVersion.workingDaysPerMonth,
        paidHoursPerDay: draftVersion.paidHoursPerDay,
        shiftHours: draftVersion.shiftHours,
        benefitsPct: draftVersion.benefitsPct,
        agencyScPct: draftVersion.agencyScPct,
        defaultTranspoDaily: draftVersion.defaultTranspoDaily,
        notes: draftVersion.notes,
        lines: draftVersion.lines.map((l) => ({
          positionCode: l.positionCode,
          basicRate: l.basicRate,
          positionPremium: l.positionPremium,
          monthlyAllowance: l.monthlyAllowance,
          applyAgencySc: l.applyAgencySc,
        })),
      });
      await loadRateCards(draftVersion.tierId, res.versionId);
      setSuccessMsg(`Rate Card (${draftVersion.effectiveFrom}) saved.`);
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Rate Card version.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStoreRow(sc: StoreRateConfig) {
    if (!canEdit) return;
    const draft = storeDrafts[sc.locationName];
    if (!draft) return;
    setSavingStoreName(sc.locationName);
    setError(null);
    setSuccessMsg(null);
    try {
      const transpoVal =
        draft.transpoStr.trim() === '' ? null : Math.max(0, Number(draft.transpoStr) || 0);
      const targetDecimal = Math.min(1, Math.max(0.01, draft.targetCsPctInput / 100));
      await saveStoreConfigApi(token, {
        locationName: sc.locationName,
        tierId: draft.tierId,
        transpoAllowanceDaily: transpoVal,
        targetCsPct: targetDecimal,
      });
      setStoreDrafts((prev) => ({
        ...prev,
        [sc.locationName]: { ...draft, dirty: false },
      }));
      setSuccessMsg(`Saved configuration for ${sc.locationName}.`);
      onUpdated?.();
      await loadRateCards(selectedTierId, selectedVersionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save store configuration.');
    } finally {
      setSavingStoreName(null);
    }
  }

  const filteredStoreConfigs = useMemo(() => {
    if (!data) return [];
    const q = storeSearch.trim().toLowerCase();
    return data.storeConfigs.filter(
      (s) =>
        !q ||
        s.locationName.toLowerCase().includes(q) ||
        s.orgLocationRef.toLowerCase().includes(q) ||
        s.tierCode.toLowerCase().includes(q)
    );
  }, [data, storeSearch]);

  return (
    <div className="d-flex flex-column gap-3">
      {error && (
        <div className="alert alert-danger py-2 px-3 mb-0 small d-flex align-items-center gap-2">
          <AlertTriangle size={15} />
          {error}
        </div>
      )}
      {successMsg && (
        <div className="alert alert-success py-2 px-3 mb-0 small d-flex align-items-center gap-2">
          <CheckCircle2 size={15} />
          {successMsg}
        </div>
      )}

      {/* Tier & Effective Date Selector + Rate Tables */}
      <div className="mp-panel">
        <div className="mp-panel-header">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <select
              className="form-select form-select-sm"
              style={{ width: 'auto', minWidth: 130, maxWidth: '100%' }}
              value={selectedTierId ?? ''}
              onChange={(e) => {
                const tid = Number(e.target.value);
                if (data && tid) selectVersionIntoDraft(data, tid);
              }}
              aria-label="Select Wage Tier"
            >
              {data?.tiers.map((t) => (
                <option key={t.tierId} value={t.tierId}>
                  {t.tierCode}
                </option>
              ))}
            </select>

            {canEdit && (
              <div className="btn-group btn-group-sm" role="group" aria-label="Manage Wage Tier">
                <button
                  type="button"
                  className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={openAddTierModal}
                >
                  <Plus size={13} />
                  New Tier
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={openEditTierModal}
                  disabled={!activeTier}
                  title="Edit Tier Code, Name, or Description"
                >
                  <Pencil size={12} />
                  Edit Tier
                </button>
              </div>
            )}

            <select
              className="form-select form-select-sm"
              style={{ width: 165 }}
              value={selectedVersionId ?? ''}
              onChange={(e) => {
                const vid = Number(e.target.value);
                if (data && selectedTierId && vid) selectVersionIntoDraft(data, selectedTierId, vid);
              }}
              aria-label="Select Effective Date Version"
            >
              {tierVersions.length === 0 && <option value="">No rate versions yet</option>}
              {tierVersions.map((v) => (
                <option key={v.versionId} value={v.versionId}>
                  Eff. {v.effectiveFrom}
                </option>
              ))}
            </select>

            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={openNewEffectiveDateModal}
                disabled={!activeTier}
              >
                <CalendarPlus size={13} />
                New Effective Date
              </button>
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
              className="btn btn-sm btn-outline-secondary"
              onClick={() => void loadRateCards(selectedTierId, selectedVersionId)}
              disabled={loading}
              title="Reload Rate Cards"
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
              disabled={!activeTier || !draftVersion || !data}
              onClick={() =>
                activeTier &&
                draftVersion &&
                data &&
                exportRateCardToExcel(
                  activeTier,
                  {
                    versionId: draftVersion.versionId ?? 0,
                    tierId: draftVersion.tierId,
                    effectiveFrom: draftVersion.effectiveFrom,
                    workingDaysPerMonth: draftVersion.workingDaysPerMonth,
                    paidHoursPerDay: draftVersion.paidHoursPerDay,
                    shiftHours: draftVersion.shiftHours,
                    benefitsPct: draftVersion.benefitsPct,
                    agencyScPct: draftVersion.agencyScPct,
                    defaultTranspoDaily: draftVersion.defaultTranspoDaily,
                    notes: draftVersion.notes,
                    updatedBy: null,
                    updatedAt: null,
                    lines: computedLines,
                  },
                  data.storeConfigs
                )
              }
            >
              <FileSpreadsheet size={14} />
              Export
            </button>
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
                disabled={saving || !draftVersion || !versionDirty}
                onClick={() => void handleSaveVersion()}
              >
                <Save size={14} />
                {saving ? 'Saving...' : 'Save Rate Card'}
              </button>
            )}
          </div>
        </div>

        {/* Payroll Constants Bar */}
        {draftVersion && (
          <div className="p-3 border-bottom d-flex flex-wrap align-items-end gap-3">
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Effective From
              </label>
              <input
                type="date"
                className="form-control form-control-sm"
                disabled={!canEdit}
                value={draftVersion.effectiveFrom}
                onChange={(e) => updateDraftHeader({ effectiveFrom: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Days / Mo
              </label>
              <input
                type="number"
                min={1}
                max={31}
                className="mp-num-input d-block"
                disabled={!canEdit}
                value={draftVersion.workingDaysPerMonth}
                onChange={(e) =>
                  updateDraftHeader({
                    workingDaysPerMonth: Math.max(1, Math.min(31, Number(e.target.value) || 26)),
                  })
                }
              />
            </div>
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Paid Hrs / Day
              </label>
              <input
                type="number"
                min={1}
                max={24}
                step={0.5}
                className="mp-num-input d-block"
                disabled={!canEdit}
                value={draftVersion.paidHoursPerDay}
                onChange={(e) =>
                  updateDraftHeader({ paidHoursPerDay: Math.max(1, Number(e.target.value) || 8) })
                }
              />
            </div>
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Benefits %
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                className="mp-num-input d-block"
                disabled={!canEdit}
                value={Number((draftVersion.benefitsPct * 100).toFixed(2))}
                onChange={(e) =>
                  updateDraftHeader({
                    benefitsPct: Math.max(0, (Number(e.target.value) || 0) / 100),
                  })
                }
              />
            </div>
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Agency SC %
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                className="mp-num-input d-block"
                disabled={!canEdit}
                value={Number((draftVersion.agencyScPct * 100).toFixed(2))}
                onChange={(e) =>
                  updateDraftHeader({
                    agencyScPct: Math.max(0, (Number(e.target.value) || 0) / 100),
                  })
                }
              />
            </div>
            <div>
              <label className="form-label small fw-semibold text-secondary mb-1">
                Default Transpo/Day
              </label>
              <input
                type="number"
                min={0}
                step={5}
                className="mp-num-input d-block"
                disabled={!canEdit}
                value={draftVersion.defaultTranspoDaily}
                onChange={(e) =>
                  updateDraftHeader({
                    defaultTranspoDaily: Math.max(0, Number(e.target.value) || 0),
                  })
                }
              />
            </div>
          </div>
        )}

        {/* Salaried / Management Rates */}
        <div className="px-3 pt-3 pb-1">
          <h6 className="fw-bold mb-2">Salaried / Management Roles (Monthly Base)</h6>
        </div>
        <div className="mp-table-wrap">
          <table className="mp-table">
            <thead>
              <tr>
                <th>Position</th>
                <th className="mp-num">Monthly Basic</th>
                <th className="mp-num">Monthly Allowance</th>
                <th className="text-center">Agency SC</th>
                <th className="mp-num">Benefits</th>
                <th className="mp-num">Agency SC Amt</th>
                <th className="mp-num">Monthly Total</th>
                <th className="mp-num">Daily ({draftVersion?.workingDaysPerMonth ?? 26}d)</th>
                <th className="mp-num">Hourly ({draftVersion?.paidHoursPerDay ?? 8}h)</th>
              </tr>
            </thead>
            <tbody>
              {salariedLines.map((l) => (
                <tr key={l.positionCode}>
                  <td className="fw-semibold">{l.positionName}</td>
                  <td className="mp-num">
                    <input
                      type="number"
                      min={0}
                      step={100}
                      className="mp-num-input mp-num-input-lg"
                      disabled={!canEdit}
                      value={l.basicRate}
                      onChange={(e) =>
                        updateLine(l.positionCode, {
                          basicRate: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </td>
                  <td className="mp-num">
                    <input
                      type="number"
                      min={0}
                      step={100}
                      className="mp-num-input"
                      disabled={!canEdit}
                      value={l.monthlyAllowance}
                      onChange={(e) =>
                        updateLine(l.positionCode, {
                          monthlyAllowance: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </td>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      disabled={!canEdit}
                      checked={l.applyAgencySc}
                      onChange={(e) =>
                        updateLine(l.positionCode, { applyAgencySc: e.target.checked })
                      }
                    />
                  </td>
                  <td className="mp-num text-secondary">{formatPhp(l.benefitsAmount)}</td>
                  <td className="mp-num text-secondary">{formatPhp(l.agencyScAmount)}</td>
                  <td className="mp-num fw-semibold">{formatPhp(l.monthlyCost)}</td>
                  <td className="mp-num">{formatPhp(l.dailyRate)}</td>
                  <td className="mp-num text-secondary">{formatPhp(l.hourlyRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Daily / Agency-Staffed Rates */}
        <div className="px-3 pt-4 pb-1">
          <h6 className="fw-bold mb-2">Daily / Agency-Staffed Roles (Daily Wage Base)</h6>
        </div>
        <div className="mp-table-wrap">
          <table className="mp-table">
            <thead>
              <tr>
                <th>Position</th>
                <th className="mp-num">Daily Basic</th>
                <th className="mp-num">Allowance</th>
                <th className="text-center">Agency SC</th>
                <th className="mp-num">Benefits</th>
                <th className="mp-num">Agency SC Amt</th>
                <th className="mp-num">Daily Total</th>
                <th className="mp-num">Hourly ({draftVersion?.paidHoursPerDay ?? 8}h)</th>
                <th className="mp-num">Monthly ({draftVersion?.workingDaysPerMonth ?? 26}d)</th>
              </tr>
            </thead>
            <tbody>
              {dailyLines.map((l) => (
                <tr key={l.positionCode}>
                  <td className="fw-semibold">{l.positionName}</td>
                  <td className="mp-num">
                    <input
                      type="number"
                      min={0}
                      step={5}
                      className="mp-num-input"
                      disabled={!canEdit}
                      value={l.basicRate}
                      onChange={(e) =>
                        updateLine(l.positionCode, {
                          basicRate: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </td>
                  <td className="mp-num">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      className="mp-num-input"
                      disabled={!canEdit}
                      value={l.positionPremium}
                      onChange={(e) =>
                        updateLine(l.positionCode, {
                          positionPremium: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </td>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      disabled={!canEdit}
                      checked={l.applyAgencySc}
                      onChange={(e) =>
                        updateLine(l.positionCode, { applyAgencySc: e.target.checked })
                      }
                    />
                  </td>
                  <td className="mp-num text-secondary">{formatPhp(l.benefitsAmount)}</td>
                  <td className="mp-num text-secondary">{formatPhp(l.agencyScAmount)}</td>
                  <td className="mp-num fw-semibold">{formatPhp(l.dailyRate)}</td>
                  <td className="mp-num text-secondary">{formatPhp(l.hourlyRate)}</td>
                  <td className="mp-num fw-semibold">{formatPhp(l.monthlyCost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Store Wage Tier, Transpo Allowance Override & Target CS% Table */}
      <div className="mp-panel">
        <div className="mp-panel-header">
          <div>
            <h6 className="mb-0 fw-bold">Store Wage Tier, Transpo Override &amp; Target CS %</h6>
            <small className="text-secondary">
              Unassigned stores automatically default to NCR and 15.00% Target CS% until configured.
            </small>
          </div>
          <div className="position-relative">
            <Search
              size={14}
              className="position-absolute top-50 translate-middle-y text-secondary"
              style={{ left: 10 }}
            />
            <input
              type="text"
              className="form-control form-control-sm"
              style={{ paddingLeft: 30, width: 220 }}
              placeholder="Search store..."
              value={storeSearch}
              onChange={(e) => setStoreSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="mp-table-wrap" style={{ maxHeight: '42vh' }}>
          <table className="mp-table">
            <thead>
              <tr>
                <th>Store</th>
                <th>Wage Tier</th>
                <th className="mp-num">Transpo Override (₱/day)</th>
                <th className="mp-num">Target CS %</th>
                <th className="text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredStoreConfigs.map((sc) => {
                const draft = storeDrafts[sc.locationName] ?? {
                  tierId: sc.tierId,
                  transpoStr:
                    sc.transpoAllowanceDaily !== null ? String(sc.transpoAllowanceDaily) : '',
                  targetCsPctInput: Number((sc.targetCsPct * 100).toFixed(2)),
                  dirty: false,
                };
                return (
                  <tr key={sc.locationName}>
                    <td>
                      <div className="fw-semibold">{sc.locationName}</div>
                      <div className="text-secondary" style={{ fontSize: '0.72rem' }}>
                        {sc.orgLocationRef}
                        {!sc.isExplicitlyConfigured && ' · Default'}
                      </div>
                    </td>
                    <td>
                      <select
                        className="form-select form-select-sm"
                        style={{ width: 'auto', minWidth: 130, maxWidth: '100%' }}
                        disabled={!canEdit}
                        value={draft.tierId}
                        onChange={(e) =>
                          setStoreDrafts((prev) => ({
                            ...prev,
                            [sc.locationName]: {
                              ...draft,
                              tierId: Number(e.target.value),
                              dirty: true,
                            },
                          }))
                        }
                      >
                        {data?.tiers.map((t) => (
                          <option key={t.tierId} value={t.tierId}>
                            {t.tierCode}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="mp-num">
                      <input
                        type="number"
                        min={0}
                        step={10}
                        className="mp-num-input"
                        disabled={!canEdit}
                        placeholder="Tier def."
                        value={draft.transpoStr}
                        onChange={(e) =>
                          setStoreDrafts((prev) => ({
                            ...prev,
                            [sc.locationName]: {
                              ...draft,
                              transpoStr: e.target.value,
                              dirty: true,
                            },
                          }))
                        }
                      />
                    </td>
                    <td className="mp-num">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step={0.5}
                        className="mp-num-input"
                        disabled={!canEdit}
                        value={draft.targetCsPctInput}
                        onChange={(e) =>
                          setStoreDrafts((prev) => ({
                            ...prev,
                            [sc.locationName]: {
                              ...draft,
                              targetCsPctInput: Number(e.target.value) || 0,
                              dirty: true,
                            },
                          }))
                        }
                      />
                      <span className="text-secondary ms-1 small">%</span>
                    </td>
                    <td className="text-end">
                      {canEdit ? (
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            draft.dirty ? 'btn-primary' : 'btn-outline-secondary'
                          }`}
                          disabled={!draft.dirty || savingStoreName === sc.locationName}
                          onClick={() => void handleSaveStoreRow(sc)}
                        >
                          {savingStoreName === sc.locationName ? 'Saving...' : 'Save'}
                        </button>
                      ) : (
                        <span className="text-secondary small">
                          {formatPct(sc.targetCsPct)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Wage Tier Modal */}
      {tierModal.open && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ zIndex: 1065, backgroundColor: 'rgba(0, 0, 0, 0.45)', backdropFilter: 'blur(2px)' }}
        >
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: 460 }}>
            <div className="modal-content mp-modal-content rounded-4 shadow">
              <div className="modal-header border-bottom py-3">
                <h5 className="modal-title h6 fw-bold mb-0">
                  {tierModal.mode === 'add' ? 'Add New Wage Tier' : 'Edit Wage Tier'}
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={modalBusy}
                  onClick={() => setTierModal({ open: false })}
                />
              </div>

              <div className="modal-body d-flex flex-column gap-3 py-3">
                {modalError && (
                  <div className="alert alert-danger py-2 px-3 mb-0 small d-flex align-items-center gap-2">
                    <AlertTriangle size={14} />
                    {modalError}
                  </div>
                )}

                <div>
                  <label className="form-label small fw-semibold mb-1">Tier Code</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    maxLength={30}
                    placeholder="e.g. VISAYAS"
                    disabled={modalBusy}
                    value={tierModal.tierCode}
                    onChange={(e) =>
                      setTierModal({ ...tierModal, tierCode: e.target.value })
                    }
                  />
                  {tierModal.tierCode.trim() && (
                    <div className="form-text">
                      Saved as code:{' '}
                      <code>{normalizeTierCodePreview(tierModal.tierCode)}</code>
                    </div>
                  )}
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">Tier Name</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    maxLength={80}
                    placeholder="e.g. Visayas Provincial"
                    disabled={modalBusy}
                    value={tierModal.tierName}
                    onChange={(e) =>
                      setTierModal({ ...tierModal, tierName: e.target.value })
                    }
                  />
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">
                    Description <span className="text-secondary fw-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    maxLength={200}
                    placeholder="e.g. Regional wage base for Cebu / Iloilo stores"
                    disabled={modalBusy}
                    value={tierModal.description}
                    onChange={(e) =>
                      setTierModal({ ...tierModal, description: e.target.value })
                    }
                  />
                </div>

                {tierModal.mode === 'add' && data && data.tiers.length > 0 && (
                  <div>
                    <label className="form-label small fw-semibold mb-1">
                      Copy Initial Rates From
                    </label>
                    <select
                      className="form-select form-select-sm"
                      disabled={modalBusy}
                      value={tierModal.cloneFromTierId}
                      onChange={(e) =>
                        setTierModal({ ...tierModal, cloneFromTierId: e.target.value })
                      }
                    >
                      <option value="">Start from blank (₱0.00)</option>
                      {data.tiers.map((t) => (
                        <option key={t.tierId} value={String(t.tierId)}>
                          {t.tierCode} (latest version)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {tierModal.mode === 'edit' && (
                  <p className="text-secondary small mb-0">
                    Updating the Tier Code or Name automatically applies to all stores and rate versions linked to this tier.
                  </p>
                )}
              </div>

              <div className="modal-footer mp-modal-footer rounded-bottom-4 py-2">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={modalBusy}
                  onClick={() => setTierModal({ open: false })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={
                    modalBusy ||
                    !normalizeTierCodePreview(tierModal.tierCode) ||
                    !tierModal.tierName.trim()
                  }
                  onClick={() => void handleSubmitTierModal()}
                >
                  {modalBusy
                    ? 'Saving...'
                    : tierModal.mode === 'add'
                      ? 'Create Tier'
                      : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Effective Date Version Modal */}
      {effModal.open && activeTier && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ zIndex: 1065, backgroundColor: 'rgba(0, 0, 0, 0.45)', backdropFilter: 'blur(2px)' }}
        >
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: 460 }}>
            <div className="modal-content mp-modal-content rounded-4 shadow">
              <div className="modal-header border-bottom py-3">
                <h5 className="modal-title h6 fw-bold mb-0">
                  New Effective Date — {activeTier.tierCode}
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={modalBusy}
                  onClick={() => setEffModal({ open: false })}
                />
              </div>

              <div className="modal-body d-flex flex-column gap-3 py-3">
                {modalError && (
                  <div className="alert alert-danger py-2 px-3 mb-0 small d-flex align-items-center gap-2">
                    <AlertTriangle size={14} />
                    {modalError}
                  </div>
                )}

                <p className="text-secondary small mb-0">
                  Create a new wage schedule effective from a future or new date. Historical Daily Man-Hours budgets keep using their prior effective rates.
                </p>

                <div>
                  <label className="form-label small fw-semibold mb-1">Effective From</label>
                  <input
                    type="date"
                    className="form-control form-control-sm"
                    disabled={modalBusy}
                    value={effModal.effectiveFrom}
                    onChange={(e) =>
                      setEffModal({ ...effModal, effectiveFrom: e.target.value })
                    }
                  />
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">
                    Copy Rates From
                  </label>
                  <select
                    className="form-select form-select-sm"
                    disabled={modalBusy}
                    value={effModal.cloneFromVersionId}
                    onChange={(e) =>
                      setEffModal({ ...effModal, cloneFromVersionId: e.target.value })
                    }
                  >
                    <option value="">Start from blank (₱0.00)</option>
                    {tierVersions.map((v) => (
                      <option key={v.versionId} value={String(v.versionId)}>
                        Eff. {v.effectiveFrom}
                        {v.notes ? ` — ${v.notes}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">
                    Notes <span className="text-secondary fw-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    maxLength={250}
                    placeholder="e.g. 2027 NCR Minimum Wage Order"
                    disabled={modalBusy}
                    value={effModal.notes}
                    onChange={(e) =>
                      setEffModal({ ...effModal, notes: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="modal-footer mp-modal-footer rounded-bottom-4 py-2">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={modalBusy}
                  onClick={() => setEffModal({ open: false })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={modalBusy || !effModal.effectiveFrom}
                  onClick={() => void handleSubmitEffectiveDateModal()}
                >
                  {modalBusy ? 'Creating...' : 'Create Rate Version'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
