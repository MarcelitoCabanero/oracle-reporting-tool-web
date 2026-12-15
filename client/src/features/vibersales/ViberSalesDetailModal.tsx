import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import {
  ApiError,
  fetchViberSalesDetail,
  formatAmount,
  formatPct,
  formatPeso,
  formatPhTimestamp,
  formatQty,
  formatViberHeaderDate,
  reopenViberSalesEod,
  verifyViberSalesEod,
  type ViberSalesDetail,
} from './viberSalesApi';
import { exportViberSalesPng } from './viberSalesPngExport';

interface ViberSalesDetailModalProps {
  eodId: number | null;
  token: string;
  canVerify: boolean;
  onClose: () => void;
  onRecordUpdated: (updated: ViberSalesDetail) => void;
}

export function ViberSalesDetailModal({
  eodId,
  token,
  canVerify,
  onClose,
  onRecordUpdated,
}: ViberSalesDetailModalProps) {
  const [detail, setDetail] = useState<ViberSalesDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [mutating, setMutating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'verify' | 'reopen' | null>(null);

  const loadDetail = useCallback(async () => {
    if (!eodId) return;
    setLoading(true);
    setError(null);
    setActionFeedback(null);
    try {
      const res = await fetchViberSalesDetail(token, eodId);
      setDetail(res.record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load EOD report details.');
    } finally {
      setLoading(false);
    }
  }, [token, eodId]);

  useEffect(() => {
    if (eodId !== null) {
      void loadDetail();
    } else {
      setDetail(null);
      setError(null);
      setActionFeedback(null);
      setConfirmAction(null);
    }
  }, [eodId, loadDetail]);

  useEffect(() => {
    if (eodId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmAction && !mutating) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [eodId, confirmAction, mutating, onClose]);

  if (eodId === null) return null;

  async function handleConfirmMutation() {
    if (!detail || !confirmAction) return;
    setMutating(true);
    setActionFeedback(null);
    try {
      const res =
        confirmAction === 'verify'
          ? await verifyViberSalesEod(token, detail.eodId)
          : await reopenViberSalesEod(token, detail.eodId);
      setDetail(res.record);
      onRecordUpdated(res.record);
      setActionFeedback({ type: 'success', text: res.message });
    } catch (err) {
      if (err instanceof ApiError && err.record) {
        setDetail(err.record);
        onRecordUpdated(err.record);
      }
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update EOD verification status.',
      });
    } finally {
      setMutating(false);
      setConfirmAction(null);
    }
  }

  async function handleExportPng() {
    if (!detail) return;
    setExporting(true);
    setActionFeedback(null);
    try {
      await exportViberSalesPng(detail);
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to export PNG image.',
      });
    } finally {
      setExporting(false);
    }
  }

  const isVerified = detail?.status === 'Verified';

  return (
    <>
      <div
        className="vs-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Viber Sales EOD Review"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !confirmAction && !mutating) {
            onClose();
          }
        }}
      >
        <div className="vs-modal-dialog">
          {/* Header */}
          <div className="vs-modal-header">
            <div className="min-w-0">
              <div className="d-flex flex-wrap align-items-center gap-2">
                <h2 className="h6 fw-bold mb-0">
                  {detail
                    ? `${detail.locationName}: ${formatViberHeaderDate(detail.businessDate)}`
                    : `Viber Sales EOD #${eodId}`}
                </h2>
                {detail && (
                  <span
                    className={`vs-status-badge ${isVerified ? 'is-verified' : 'is-pending'}`}
                  >
                    {isVerified ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                    <span>{detail.status}</span>
                  </span>
                )}
              </div>
              {detail && (
                <div className="small text-secondary mt-1">
                  Submitted {formatPhTimestamp(detail.submittedAt)}
                  {detail.submittedBy ? ` by ${detail.submittedBy}` : ''}
                  {detail.updatedAt ? ` • Last updated ${formatPhTimestamp(detail.updatedAt)}` : ''}
                </div>
              )}
            </div>

            <div className="d-flex align-items-center gap-1 flex-shrink-0">
              <button
                type="button"
                className="btn btn-sm btn-light border"
                onClick={() => void loadDetail()}
                disabled={loading || mutating}
                title="Refresh latest snapshot"
                aria-label="Refresh latest snapshot"
              >
                <RefreshCw size={14} className={loading ? 'spin' : ''} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border"
                onClick={onClose}
                disabled={mutating}
                aria-label="Close EOD review modal"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="vs-modal-body">
            {actionFeedback && (
              <div
                className={`alert ${
                  actionFeedback.type === 'success' ? 'alert-success' : 'alert-danger'
                } py-2 px-3 mb-0 small d-flex align-items-center gap-2`}
                role="status"
              >
                {actionFeedback.type === 'success' ? (
                  <CheckCircle2 size={15} className="flex-shrink-0" />
                ) : (
                  <AlertCircle size={15} className="flex-shrink-0" />
                )}
                <span>{actionFeedback.text}</span>
              </div>
            )}

            {loading && !detail ? (
              <div className="vs-empty-state">
                <div className="spinner-border spinner-border-sm text-primary me-2" role="status" />
                <span>Loading EOD snapshot...</span>
              </div>
            ) : error && !detail ? (
              <div className="alert alert-danger mb-0 small d-flex align-items-center gap-2">
                <AlertCircle size={16} className="flex-shrink-0" />
                <span>{error}</span>
              </div>
            ) : detail ? (
              <>
                {/* Sales & Target + Manpower KPIs */}
                <div className="vs-detail-kpi-strip">
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">Net Sales</div>
                    <div className="vs-detail-kpi-value">{formatPeso(detail.netSales)}</div>
                    <div className="vs-detail-kpi-meta">
                      Tgt {formatAmount(detail.targetNetSales)} •{' '}
                      <strong>{formatPct(detail.netSalesAchievePct)}</strong>
                    </div>
                  </div>
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">Cum Net Sales</div>
                    <div className="vs-detail-kpi-value">{formatPeso(detail.cumNetSales)}</div>
                    <div className="vs-detail-kpi-meta">
                      Mo. Tgt {formatAmount(detail.monthlyTargetNetSales)} •{' '}
                      <strong>{formatPct(detail.cumAchievePct)}</strong>
                    </div>
                  </div>
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">CC</div>
                    <div className="vs-detail-kpi-value">{formatQty(detail.customerCount)}</div>
                    <div className="vs-detail-kpi-meta">Customer Count</div>
                  </div>
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">APC</div>
                    <div className="vs-detail-kpi-value">{formatPeso(detail.apc)}</div>
                    <div className="vs-detail-kpi-meta">Average Per Check</div>
                  </div>
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">MH</div>
                    <div className="vs-detail-kpi-value">{formatQty(detail.manHours)}</div>
                    <div className="vs-detail-kpi-meta">Man Hours</div>
                  </div>
                  <div className="vs-detail-kpi-cell">
                    <div className="vs-detail-kpi-label">CS</div>
                    <div className="vs-detail-kpi-value">{formatPeso(detail.costOfStaff)}</div>
                    <div className="vs-detail-kpi-meta">
                      CS %: <strong>{formatPct(detail.csPct)}</strong>
                    </div>
                  </div>
                </div>

                {/* Two-column EOD Breakdown */}
                <div className="vs-detail-grid">
                  {/* Left Column */}
                  <div className="vs-detail-column">
                    {/* Discounts */}
                    <section className="vs-section">
                      <div className="vs-section-head">Discounts</div>
                      <table className="vs-kv-table">
                        <thead>
                          <tr>
                            <th>Discount Type</th>
                            <th className="vs-num">Qty</th>
                            <th className="vs-num">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="vs-kv-label">SC</td>
                            <td className="vs-num">{formatQty(detail.scDiscQty)}</td>
                            <td className="vs-num">{formatPeso(detail.scDiscAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">PWD</td>
                            <td className="vs-num">{formatQty(detail.pwdDiscQty)}</td>
                            <td className="vs-num">{formatPeso(detail.pwdDiscAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Emp / NatAth / Solo Parent</td>
                            <td className="vs-num">{formatQty(detail.empDiscQty)}</td>
                            <td className="vs-num">{formatPeso(detail.empDiscAmt)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </section>

                    {/* MSR Categories */}
                    <section className="vs-section">
                      <div className="vs-section-head">MSR Categories</div>
                      <table className="vs-kv-table">
                        <thead>
                          <tr>
                            <th>Category</th>
                            <th className="vs-num">Qty</th>
                            <th className="vs-num">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="vs-kv-label">Dnt sold</td>
                            <td className="vs-num">{formatQty(detail.donutSoldQty)}</td>
                            <td className="vs-num">{formatPeso(detail.donutSoldAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Bvg</td>
                            <td className="vs-num">{formatQty(detail.beverageQty)}</td>
                            <td className="vs-num">{formatPeso(detail.beverageAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">JPops</td>
                            <td className="vs-num">{formatQty(detail.jpopsQty)}</td>
                            <td className="vs-num">{formatPeso(detail.jpopsAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">JClub</td>
                            <td className="vs-num">{formatQty(detail.jclubQty)}</td>
                            <td className="vs-num">{formatPeso(detail.jclubAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Pastry</td>
                            <td className="vs-num">{formatQty(detail.pastryQty)}</td>
                            <td className="vs-num">{formatPeso(detail.pastryAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">JCool</td>
                            <td className="vs-num">{formatQty(detail.jcoolQty)}</td>
                            <td className="vs-num">{formatPeso(detail.jcoolAmt)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </section>

                    {/* Menu Item Highlights */}
                    <section className="vs-section">
                      <div className="vs-section-head">Menu Item Highlights</div>
                      <table className="vs-kv-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th className="vs-num">Qty</th>
                            <th className="vs-num">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="vs-kv-label">Family Treats</td>
                            <td className="vs-num">{formatQty(detail.familyTreatsQty)}</td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Hot Food</td>
                            <td className="vs-num">{formatQty(detail.hotFoodQty)}</td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Premium Donuts</td>
                            <td className="vs-num">{formatQty(detail.premiumDonutsQty)}</td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Signature Drinks 20g</td>
                            <td className="vs-num">{formatQty(detail.sigDrinks20gQty)}</td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Signature Drinks 10g</td>
                            <td className="vs-num">{formatQty(detail.sigDrinks10gQty)}</td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Merchandise</td>
                            <td className="vs-num">{formatQty(detail.merchandiseQty)}</td>
                            <td className="vs-num">{formatPeso(detail.merchandiseAmt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Eco Bag</td>
                            <td className="vs-num">{formatQty(detail.ecoBagQty)}</td>
                            <td className="vs-num">{formatPeso(detail.ecoBagAmt)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </section>
                  </div>

                  {/* Right Column */}
                  <div className="vs-detail-column">
                    {/* Donut Waste & Buffer Summary */}
                    <section className="vs-section">
                      <div className="vs-section-head">Donut Waste &amp; Buffer Summary</div>
                      <table className="vs-kv-table">
                        <tbody>
                          <tr>
                            <td className="vs-kv-label">WP (Waste Plain)</td>
                            <td className="vs-num">{formatQty(detail.wastePlainWp)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WT (Waste Topping)</td>
                            <td className="vs-num">{formatQty(detail.wasteToppingWt)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Waste Dough</td>
                            <td className="vs-num">
                              {formatQty(detail.wasteDoughPcs)} pcs /{' '}
                              {formatQty(detail.wasteDoughGrams)} g
                            </td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Raw Waste</td>
                            <td className="vs-num">{formatQty(detail.rawWaste)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WFrozen Dough</td>
                            <td className="vs-num">{formatQty(detail.wasteFrozenDough)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WE (Waste Estimate)</td>
                            <td className="vs-num">{formatQty(detail.wasteEstimateWe)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WPL (Waste Plain)</td>
                            <td className="vs-num">{formatQty(detail.wastePlainWpl)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WS (Waste Sales)</td>
                            <td className="vs-num">{formatQty(detail.wasteSalesWs)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">WJPops (Boxes)</td>
                            <td className="vs-num">{formatQty(detail.wasteJpopsBoxes)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Staff Meal</td>
                            <td className="vs-num">{formatQty(detail.staffMealPcs)} pcs</td>
                          </tr>
                        </tbody>
                      </table>
                    </section>

                    {/* Percentage Allocation */}
                    <section className="vs-section">
                      <div className="vs-section-head">Percentage Allocation</div>
                      <table className="vs-kv-table">
                        <thead>
                          <tr>
                            <th>Bucket</th>
                            <th className="vs-num">Qty</th>
                            <th className="vs-num">%</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="vs-kv-label">Sold</td>
                            <td className="vs-num">{formatQty(detail.allocSoldQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocSoldPct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">FOC</td>
                            <td className="vs-num">{formatQty(detail.allocFocQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocFocPct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Waste</td>
                            <td className="vs-num">{formatQty(detail.allocWasteQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocWastePct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Buffer</td>
                            <td className="vs-num">{formatQty(detail.allocBufferQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocBufferPct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Variance</td>
                            <td className="vs-num">{formatQty(detail.allocVarianceQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocVariancePct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label">Transfer</td>
                            <td className="vs-num">{formatQty(detail.allocTransferQty)}</td>
                            <td className="vs-num">{formatPct(detail.allocTransferPct)}</td>
                          </tr>
                          <tr>
                            <td className="vs-kv-label fw-semibold">Produced</td>
                            <td className="vs-num fw-semibold">
                              {formatQty(detail.allocProducedQty)}
                            </td>
                            <td className="vs-num text-secondary">—</td>
                          </tr>
                        </tbody>
                      </table>
                    </section>

                    {/* Last 4 Hours Sold Donuts */}
                    <section className="vs-section">
                      <div className="vs-section-head">
                        <span>Last 4 Hours Sold Donuts</span>
                        <span className="small fw-normal text-secondary">
                          Last Transaction: <strong>{detail.lastTransactionTime ?? '—'}</strong>
                        </span>
                      </div>
                      <table className="vs-kv-table">
                        <thead>
                          <tr>
                            <th>Hour Window</th>
                            <th className="vs-num">Ring / Shell eq.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.last4Hours.length === 0 ? (
                            <tr>
                              <td colSpan={2} className="text-secondary text-center py-2">
                                No hourly donut breakdown recorded.
                              </td>
                            </tr>
                          ) : (
                            detail.last4Hours.map((slot, idx) => (
                              <tr key={`${slot.hourLabel}-${idx}`}>
                                <td className="vs-kv-label">{slot.hourLabel}</td>
                                <td className="vs-num">
                                  {formatQty(slot.ringQty)} / {formatQty(slot.shellQty)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </section>
                  </div>
                </div>

                {/* Sign-off & Remarks */}
                <section className="vs-section">
                  <div className="vs-signoff-grid">
                    <div>
                      <div className="vs-signoff-label">Remarks</div>
                      <div className="vs-signoff-value fw-normal">
                        {detail.remarks?.trim() || (
                          <span className="text-secondary">No remarks provided.</span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="vs-signoff-label">Manager</div>
                      <div className="vs-signoff-value">{detail.managerName || '—'}</div>
                    </div>
                    <div>
                      <div className="vs-signoff-label">Verified By</div>
                      {isVerified ? (
                        <div>
                          <div className="vs-signoff-value text-success">
                            {detail.verifiedBy || 'Verified'}
                          </div>
                          <div className="vs-cell-sub">
                            {formatPhTimestamp(detail.verifiedAt)}
                          </div>
                        </div>
                      ) : (
                        <div className="vs-signoff-value text-secondary">Pending Verification</div>
                      )}
                    </div>
                  </div>
                </section>
              </>
            ) : null}
          </div>

          {/* Footer Actions */}
          <div className="vs-modal-footer">
            <div className="d-flex align-items-center gap-2">
              {detail && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={() => void handleExportPng()}
                  disabled={exporting || mutating}
                >
                  <Download size={14} />
                  <span>{exporting ? 'Rendering PNG...' : 'Export PNG'}</span>
                </button>
              )}
            </div>

            <div className="d-flex align-items-center gap-2">
              <button
                type="button"
                className="btn btn-sm btn-light border"
                onClick={onClose}
                disabled={mutating}
              >
                Close
              </button>

              {detail && canVerify && detail.status === 'Pending' && (
                <button
                  type="button"
                  className="btn btn-sm btn-success d-inline-flex align-items-center gap-1"
                  onClick={() => setConfirmAction('verify')}
                  disabled={mutating}
                >
                  <Lock size={14} />
                  <span>Verify &amp; Lock EOD</span>
                </button>
              )}

              {detail && canVerify && detail.status === 'Verified' && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-warning d-inline-flex align-items-center gap-1"
                  onClick={() => setConfirmAction('reopen')}
                  disabled={mutating}
                >
                  <RotateCcw size={14} />
                  <span>Reopen / Unverify</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmAction === 'verify'}
        title="Verify & Lock EOD Report?"
        message={
          detail
            ? `Verifying ${detail.locationName} (${formatViberHeaderDate(detail.businessDate)}) will stamp your name as Verified By and lock the report in Desktop against further store edits.`
            : 'Confirm EOD verification?'
        }
        confirmText={mutating ? 'Verifying...' : 'Verify & Lock'}
        confirmVariant="success"
        busy={mutating}
        onCancel={() => !mutating && setConfirmAction(null)}
        onConfirm={() => void handleConfirmMutation()}
      />

      <ConfirmDialog
        open={confirmAction === 'reopen'}
        title="Reopen Verified EOD Report?"
        message={
          detail
            ? `Reopening ${detail.locationName} (${formatViberHeaderDate(detail.businessDate)}) will clear the Verified By stamp and unlock the report in Desktop so the store can resubmit corrections.`
            : 'Confirm reopening EOD report?'
        }
        confirmText={mutating ? 'Reopening...' : 'Reopen to Pending'}
        confirmVariant="warning"
        busy={mutating}
        onCancel={() => !mutating && setConfirmAction(null)}
        onConfirm={() => void handleConfirmMutation()}
      />
    </>
  );
}
