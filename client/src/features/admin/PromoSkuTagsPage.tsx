import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Store as StoreIcon,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import {
  StoreMultiSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';

interface PromoSkuCampaignRun {
  tagId: number;
  itemNumber: string;
  campaignName: string;
  dateFrom: string | null;
  dateTo: string | null;
  storeScope: string;
  storeNames: string[];
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface PromoSkuTagItem {
  itemNumber: string;
  itemName: string;
  majorGroup: string;
  familyGroup: string;
  isGeneric: boolean;
  campaigns: PromoSkuCampaignRun[];
  inCatalog: boolean;
}

type TagFilterMode = 'ALL' | 'GENERIC' | 'STANDARD';

function formatShortRange(dateFrom: string | null, dateTo: string | null): string {
  if (!dateFrom || !dateTo) return 'Any dates';
  const fmt = (iso: string) => {
    const d = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  return dateFrom === dateTo ? fmt(dateFrom) : `${fmt(dateFrom)} – ${fmt(dateTo)}`;
}

function getShortStoreCode(loc: string): string {
  const idx = loc.lastIndexOf('-');
  return idx >= 0 ? loc.slice(idx + 1).trim() : loc.trim();
}

function formatStoreScopeSummary(storeNames: string[]): string {
  if (!storeNames || storeNames.length === 0) return 'ALL STORES';
  if (storeNames.length <= 3) return storeNames.map(getShortStoreCode).join(', ');
  return `${storeNames.length} stores (${storeNames
    .slice(0, 2)
    .map(getShortStoreCode)
    .join(', ')}…)`;
}

export function PromoSkuTagsPage() {
  const { token } = useAuth();

  const [items, setItems] = useState<PromoSkuTagItem[]>([]);
  const [stores, setStores] = useState<StoreSearchOption[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMode, setFilterMode] = useState<TagFilterMode>('ALL');
  const [selectedItemNumber, setSelectedItemNumber] = useState<string | null>(null);

  // Add / Edit Campaign Run form state
  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [campaignName, setCampaignName] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [storeNames, setStoreNames] = useState<string[]>([]);
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [deletingTagId, setDeletingTagId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Manual SKU add modal state
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [manualItemNumber, setManualItemNumber] = useState<string>('');
  const [manualCampaignName, setManualCampaignName] = useState<string>('');
  const [manualDateFrom, setManualDateFrom] = useState<string>('');
  const [manualDateTo, setManualDateTo] = useState<string>('');
  const [manualStoreNames, setManualStoreNames] = useState<string[]>([]);
  const [manualNotes, setManualNotes] = useState<string>('');

  const resetCampaignForm = () => {
    setEditingTagId(null);
    setCampaignName('');
    setDateFrom('');
    setDateTo('');
    setStoreNames([]);
    setNotes('');
  };

  const loadItems = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/promo-sku-tags', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load Promo SKU Tags.');
      }
      const nextList: PromoSkuTagItem[] = data.items ?? [];
      setItems(nextList);
      if (Array.isArray(data.stores)) {
        setStores(data.stores as StoreSearchOption[]);
      }
      setSelectedItemNumber((current) => {
        if (current && nextList.some((i) => i.itemNumber === current)) return current;
        const firstGeneric = nextList.find((i) => i.isGeneric);
        return firstGeneric?.itemNumber ?? nextList[0]?.itemNumber ?? null;
      });
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const selectedItem = useMemo(
    () => items.find((i) => i.itemNumber === selectedItemNumber) ?? null,
    [items, selectedItemNumber]
  );

  useEffect(() => {
    resetCampaignForm();
    setFeedback(null);
  }, [selectedItemNumber]);

  const counts = useMemo(() => {
    let generic = 0;
    for (const item of items) {
      if (item.isGeneric) generic++;
    }
    return {
      all: items.length,
      generic,
      standard: items.length - generic,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((item) => {
        if (filterMode === 'GENERIC' && !item.isGeneric) return false;
        if (filterMode === 'STANDARD' && item.isGeneric) return false;
        if (!q) return true;
        return (
          item.itemNumber.toLowerCase().includes(q) ||
          item.itemName.toLowerCase().includes(q) ||
          item.campaigns.some(
            (c) =>
              c.campaignName.toLowerCase().includes(q) ||
              c.storeScope.toLowerCase().includes(q) ||
              c.notes.toLowerCase().includes(q)
          )
        );
      })
      .sort((a, b) => {
        if (a.campaigns.length !== b.campaigns.length) {
          return b.campaigns.length - a.campaigns.length;
        }
        return a.itemName.localeCompare(b.itemName);
      });
  }, [items, searchQuery, filterMode]);

  function startEditingRun(run: PromoSkuCampaignRun) {
    setEditingTagId(run.tagId);
    setCampaignName(run.campaignName);
    setDateFrom(run.dateFrom ?? '');
    setDateTo(run.dateTo ?? '');
    setStoreNames(run.storeNames ?? []);
    setNotes(run.notes ?? '');
    setFeedback(null);
  }

  async function handleSaveCampaignRun(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedItem) return;
    if (!campaignName.trim()) {
      setFeedback({ type: 'error', message: 'Specific Campaign / Promo Name is required.' });
      return;
    }
    if ((dateFrom && !dateTo) || (!dateFrom && dateTo)) {
      setFeedback({
        type: 'error',
        message: 'Provide both Date From and Date To, or leave both blank.',
      });
      return;
    }
    if (dateFrom && dateTo && dateTo < dateFrom) {
      setFeedback({ type: 'error', message: 'Date To cannot be earlier than Date From.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const isEdit = editingTagId !== null;
      const url = isEdit
        ? `/api/admin/promo-sku-tags/${editingTagId}`
        : '/api/admin/promo-sku-tags';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          itemNumber: selectedItem.itemNumber,
          campaignName: campaignName.trim(),
          dateFrom: dateFrom || null,
          dateTo: dateTo || null,
          storeNames,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save campaign mapping.');
      }
      setItems(data.items ?? []);
      resetCampaignForm();
      setFeedback({ type: 'success', message: data.message || 'Campaign mapping saved.' });
      window.dispatchEvent(new CustomEvent('promo-sku-tags-updated'));
    } catch (err) {
      setFeedback({ type: 'error', message: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRun(tagId: number) {
    if (!token) return;
    setDeletingTagId(tagId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/promo-sku-tags/${tagId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to remove campaign mapping.');
      }
      const nextList: PromoSkuTagItem[] = data.items ?? [];
      setItems(nextList);
      if (editingTagId === tagId) {
        resetCampaignForm();
      }
      if (selectedItemNumber && !nextList.some((i) => i.itemNumber === selectedItemNumber)) {
        setSelectedItemNumber(nextList[0]?.itemNumber ?? null);
      }
      setFeedback({ type: 'success', message: data.message || 'Removed campaign mapping.' });
      window.dispatchEvent(new CustomEvent('promo-sku-tags-updated'));
    } catch (err) {
      setFeedback({ type: 'error', message: (err as Error).message });
    } finally {
      setDeletingTagId(null);
    }
  }

  async function handleAddManualSku(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    const code = manualItemNumber.trim();
    const cname = manualCampaignName.trim();
    if (!code || !cname) return;

    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/promo-sku-tags', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          itemNumber: code,
          campaignName: cname,
          dateFrom: manualDateFrom || null,
          dateTo: manualDateTo || null,
          storeNames: manualStoreNames,
          notes: manualNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to add campaign mapping.');
      }
      setItems(data.items ?? []);
      setSelectedItemNumber(code);
      setShowAddModal(false);
      setManualItemNumber('');
      setManualCampaignName('');
      setManualDateFrom('');
      setManualDateTo('');
      setManualStoreNames([]);
      setManualNotes('');
      setFeedback({ type: 'success', message: data.message || 'Campaign mapping added.' });
      window.dispatchEvent(new CustomEvent('promo-sku-tags-updated'));
    } catch (err) {
      setFeedback({ type: 'error', message: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="system-sales-workspace menuitem-workspace">
      {/* Header */}
      <div className="menuitem-header-bar mb-3">
        <div className="d-flex align-items-center gap-3 min-w-0">
          <div className="bom-header-icon-badge d-flex align-items-center justify-content-center rounded-3 flex-shrink-0">
            <Tags size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="h5 fw-bold mb-0 bom-main-heading">Promo SKU Tags &amp; Campaign Mapping</h2>
            <p className="menuitem-subtitle mb-0">
              Map generic POS promo SKUs (e.g. Promo SetA) to each specific campaign with its exact dates &amp; participating stores — even when two different promos share the same SKU in the same month.
            </p>
          </div>
        </div>

        <div className="d-flex align-items-center gap-2 flex-shrink-0">
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
            onClick={() => void loadItems()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn btn-sm menuitem-generate-btn d-inline-flex align-items-center gap-1"
            onClick={() => setShowAddModal(true)}
          >
            <Plus size={14} />
            <span>Tag Item #</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="alert alert-danger py-2 px-3 small mb-3 d-flex align-items-center gap-2 rounded-3">
          <AlertCircle size={15} />
          <span>{loadError}</span>
        </div>
      )}

      <div className="row g-3">
        {/* Left Column: Promotion Catalog List */}
        <div className="col-12 col-lg-5">
          <div className="menuitem-flat-panel p-3 h-100 d-flex flex-column">
            <div className="position-relative mb-2">
              <Search
                size={14}
                className="position-absolute top-50 translate-middle-y text-secondary"
                style={{ left: 10 }}
              />
              <input
                type="text"
                className="form-control form-control-sm ps-4 pe-4"
                placeholder="Search item #, POS name, or specific promo..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 position-absolute top-50 translate-middle-y text-secondary"
                  style={{ right: 8 }}
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="btn-group btn-group-sm w-100 mb-3" role="group" aria-label="Filter promo SKUs">
              <button
                type="button"
                className={`btn ${filterMode === 'ALL' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'}`}
                onClick={() => setFilterMode('ALL')}
              >
                All ({counts.all})
              </button>
              <button
                type="button"
                className={`btn ${filterMode === 'GENERIC' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'}`}
                onClick={() => setFilterMode('GENERIC')}
              >
                Shared SKU ({counts.generic})
              </button>
              <button
                type="button"
                className={`btn ${filterMode === 'STANDARD' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'}`}
                onClick={() => setFilterMode('STANDARD')}
              >
                Untagged ({counts.standard})
              </button>
            </div>

            {loading ? (
              <div className="text-center py-5 text-secondary small">
                <span className="spinner-border spinner-border-sm text-primary me-2" />
                Loading promotion SKUs...
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="text-center py-5 text-secondary small">
                No promotion SKUs match your current filter.
              </div>
            ) : (
              <div
                className="d-flex flex-column gap-1 overflow-auto pe-1"
                style={{ maxHeight: '64vh' }}
              >
                {filteredItems.map((item) => {
                  const isActive = item.itemNumber === selectedItemNumber;
                  const uniqueNames = Array.from(
                    new Set(item.campaigns.map((c) => c.campaignName))
                  );
                  return (
                    <button
                      key={item.itemNumber}
                      type="button"
                      className={`text-start border rounded-3 px-3 py-2 promo-sku-admin-row ${
                        isActive ? 'is-active' : ''
                      }`}
                      onClick={() => setSelectedItemNumber(item.itemNumber)}
                    >
                      <div className="d-flex align-items-center justify-content-between gap-2">
                        <div className="d-flex align-items-center gap-2 min-w-0">
                          <span className="store-search-option-code flex-shrink-0">
                            {item.itemNumber}
                          </span>
                          <span className="fw-semibold small text-truncate">{item.itemName}</span>
                        </div>
                        {item.campaigns.length > 0 && (
                          <span className="promo-shared-sku-badge flex-shrink-0">
                            {item.campaigns.length} {item.campaigns.length === 1 ? 'Promo' : 'Promos'}
                          </span>
                        )}
                      </div>
                      {uniqueNames.length > 0 && (
                        <div className="text-secondary mt-1 text-truncate" style={{ fontSize: '0.74rem' }}>
                          {uniqueNames.join(' · ')}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Campaign Schedule Manager for Selected POS SKU */}
        <div className="col-12 col-lg-7">
          <div className="menuitem-flat-panel p-3 p-md-4 h-100">
            {!selectedItem ? (
              <div className="text-center py-5 text-secondary">
                Select a POS promotion SKU on the left to map its specific campaigns, dates, and stores.
              </div>
            ) : (
              <>
                <div className="d-flex align-items-start justify-content-between gap-2 pb-3 mb-3 border-bottom">
                  <div>
                    <div className="d-flex align-items-center gap-2 flex-wrap">
                      <span className="store-search-option-code">{selectedItem.itemNumber}</span>
                      <h3 className="h6 fw-bold mb-0 bom-main-heading">{selectedItem.itemName}</h3>
                      {selectedItem.campaigns.length > 0 && (
                        <span className="promo-shared-sku-badge">
                          Shared SKU · {selectedItem.campaigns.length}{' '}
                          {selectedItem.campaigns.length === 1 ? 'Campaign' : 'Campaigns'}
                        </span>
                      )}
                    </div>
                    <div className="small text-secondary mt-1">
                      Family Group: <strong>{selectedItem.familyGroup}</strong>
                      {!selectedItem.inCatalog && (
                        <span className="ms-2 badge text-bg-secondary">Manual SKU Entry</span>
                      )}
                    </div>
                  </div>
                </div>

                {feedback && (
                  <div
                    className={`alert py-2 px-3 small mb-3 d-flex align-items-center gap-2 rounded-3 ${
                      feedback.type === 'success' ? 'alert-success' : 'alert-danger'
                    }`}
                  >
                    {feedback.type === 'success' ? (
                      <CheckCircle2 size={15} />
                    ) : (
                      <AlertCircle size={15} />
                    )}
                    <span>{feedback.message}</span>
                  </div>
                )}

                {/* Add / Edit Specific Campaign Mapping Form */}
                <form
                  onSubmit={handleSaveCampaignRun}
                  className="p-3 rounded-3 border mb-3 promo-sku-toggle-box"
                >
                  <div className="d-flex align-items-center justify-content-between mb-2">
                    <span className="small fw-bold bom-charcoal-text">
                      {editingTagId !== null
                        ? 'Edit Campaign Mapping'
                        : 'Add Specific Campaign Using This Generic SKU'}
                    </span>
                    {editingTagId !== null && (
                      <button
                        type="button"
                        className="btn btn-link btn-sm p-0 text-secondary text-decoration-none"
                        onClick={resetCampaignForm}
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>

                  <div className="row g-2">
                    <div className="col-12 col-md-6">
                      <label htmlFor="sku-campaign-name" className="form-label small fw-semibold mb-1">
                        Specific Promo / Campaign Name *
                      </label>
                      <input
                        id="sku-campaign-name"
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="e.g. Dinagyang Festival Promo"
                        maxLength={150}
                        required
                        value={campaignName}
                        onChange={(e) => setCampaignName(e.target.value)}
                      />
                    </div>

                    <div className="col-6 col-md-3">
                      <label htmlFor="sku-date-from" className="form-label small fw-semibold mb-1">
                        Date From
                      </label>
                      <input
                        id="sku-date-from"
                        type="date"
                        className="form-control form-control-sm"
                        value={dateFrom}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDateFrom(v);
                          if (v && (!dateTo || dateTo < v)) setDateTo(v);
                        }}
                      />
                    </div>

                    <div className="col-6 col-md-3">
                      <label htmlFor="sku-date-to" className="form-label small fw-semibold mb-1">
                        Date To
                      </label>
                      <input
                        id="sku-date-to"
                        type="date"
                        className="form-control form-control-sm"
                        value={dateTo}
                        min={dateFrom || undefined}
                        onChange={(e) => setDateTo(e.target.value)}
                      />
                    </div>

                    <div className="col-12">
                      <label htmlFor="sku-store-scope" className="form-label small fw-semibold mb-1">
                        Participating Stores (leave as ALL STORES for nationwide promos)
                      </label>
                      <StoreMultiSelect
                        id="sku-store-scope"
                        inputClassName="form-select form-select-sm"
                        stores={stores}
                        value={storeNames}
                        onChange={setStoreNames}
                        allOptionLabel="ALL STORES (Nationwide / Any Store)"
                      />
                    </div>

                    <div className="col-12">
                      <label htmlFor="sku-notes" className="form-label small fw-semibold mb-1">
                        Note (optional)
                      </label>
                      <input
                        id="sku-notes"
                        type="text"
                        className="form-control form-control-sm"
                        maxLength={500}
                        placeholder="e.g. Cebu stores only — runs week before Dinagyang"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="d-flex justify-content-end gap-2 mt-3">
                    <button
                      type="submit"
                      className="btn btn-sm menuitem-generate-btn d-inline-flex align-items-center gap-1"
                      disabled={saving || !campaignName.trim()}
                    >
                      <Save size={14} />
                      <span>
                        {saving
                          ? 'Saving...'
                          : editingTagId !== null
                          ? 'Update Campaign'
                          : 'Add Campaign Mapping'}
                      </span>
                    </button>
                  </div>
                </form>

                {/* Mapped Campaign Runs List */}
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <h4 className="small fw-bold text-uppercase text-secondary mb-0">
                    Mapped Campaigns ({selectedItem.campaigns.length})
                  </h4>
                  <span className="text-secondary" style={{ fontSize: '0.73rem' }}>
                    Users can search any campaign name below in Promotions &amp; click to auto-fill its dates &amp; stores.
                  </span>
                </div>

                {selectedItem.campaigns.length === 0 ? (
                  <div className="text-center py-4 border rounded-3 text-secondary small">
                    No campaigns mapped yet. Adding a campaign above automatically marks{' '}
                    <strong>{selectedItem.itemNumber}</strong> as a <strong>Shared SKU</strong>.
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-2">
                    {selectedItem.campaigns.map((run) => (
                      <div
                        key={run.tagId}
                        className={`border rounded-3 px-3 py-2 promo-sku-campaign-card ${
                          editingTagId === run.tagId ? 'is-editing' : ''
                        }`}
                      >
                        <div className="d-flex align-items-start justify-content-between gap-2">
                          <div className="min-w-0">
                            <div className="fw-bold small bom-charcoal-text">
                              {run.campaignName}
                            </div>
                            <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
                              <span className="menuitem-meta-pill d-inline-flex align-items-center gap-1">
                                <CalendarDays size={11} />
                                <span>{formatShortRange(run.dateFrom, run.dateTo)}</span>
                              </span>
                              <span
                                className="menuitem-meta-pill d-inline-flex align-items-center gap-1"
                                title={
                                  run.storeNames.length > 0
                                    ? run.storeNames.join(', ')
                                    : 'ALL STORES'
                                }
                              >
                                <StoreIcon size={11} />
                                <span>{formatStoreScopeSummary(run.storeNames)}</span>
                              </span>
                            </div>
                            {run.notes && (
                              <div className="text-secondary mt-1" style={{ fontSize: '0.75rem' }}>
                                {run.notes}
                              </div>
                            )}
                          </div>

                          <div className="d-flex align-items-center gap-1 flex-shrink-0">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary py-1 px-2"
                              onClick={() => startEditingRun(run)}
                              disabled={saving || deletingTagId === run.tagId}
                              title="Edit campaign mapping"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger py-1 px-2"
                              onClick={() => void handleDeleteRun(run.tagId)}
                              disabled={saving || deletingTagId === run.tagId}
                              title="Delete campaign mapping"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Add Manual SKU Modal */}
      {showAddModal && (
        <div
          className="modal d-block"
          tabIndex={-1}
          role="dialog"
          style={{ background: 'rgba(15, 23, 42, 0.5)' }}
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="modal-dialog modal-dialog-centered"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-content rounded-4 border shadow">
              <div className="modal-header border-bottom">
                <h5 className="modal-title h6 fw-bold mb-0 d-flex align-items-center gap-2">
                  <Tags size={16} />
                  <span>Tag Promo Item Number with Campaign</span>
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setShowAddModal(false)}
                  aria-label="Close"
                />
              </div>
              <form onSubmit={handleAddManualSku}>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-12 col-sm-5">
                      <label htmlFor="manual-sku-number" className="form-label small fw-semibold mb-1">
                        POS Item Number *
                      </label>
                      <input
                        id="manual-sku-number"
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="e.g. 9711078"
                        maxLength={50}
                        required
                        value={manualItemNumber}
                        onChange={(e) => setManualItemNumber(e.target.value)}
                      />
                    </div>
                    <div className="col-12 col-sm-7">
                      <label htmlFor="manual-campaign-name" className="form-label small fw-semibold mb-1">
                        Specific Campaign Name *
                      </label>
                      <input
                        id="manual-campaign-name"
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="e.g. Sinulog Festival Promo"
                        maxLength={150}
                        required
                        value={manualCampaignName}
                        onChange={(e) => setManualCampaignName(e.target.value)}
                      />
                    </div>
                    <div className="col-6">
                      <label htmlFor="manual-date-from" className="form-label small fw-semibold mb-1">
                        Date From
                      </label>
                      <input
                        id="manual-date-from"
                        type="date"
                        className="form-control form-control-sm"
                        value={manualDateFrom}
                        onChange={(e) => {
                          const v = e.target.value;
                          setManualDateFrom(v);
                          if (v && (!manualDateTo || manualDateTo < v)) setManualDateTo(v);
                        }}
                      />
                    </div>
                    <div className="col-6">
                      <label htmlFor="manual-date-to" className="form-label small fw-semibold mb-1">
                        Date To
                      </label>
                      <input
                        id="manual-date-to"
                        type="date"
                        className="form-control form-control-sm"
                        value={manualDateTo}
                        min={manualDateFrom || undefined}
                        onChange={(e) => setManualDateTo(e.target.value)}
                      />
                    </div>
                    <div className="col-12">
                      <label htmlFor="manual-store-scope" className="form-label small fw-semibold mb-1">
                        Participating Stores
                      </label>
                      <StoreMultiSelect
                        id="manual-store-scope"
                        inputClassName="form-select form-select-sm"
                        stores={stores}
                        value={manualStoreNames}
                        onChange={setManualStoreNames}
                        allOptionLabel="ALL STORES (Nationwide / Any Store)"
                      />
                    </div>
                    <div className="col-12">
                      <label htmlFor="manual-sku-notes" className="form-label small fw-semibold mb-1">
                        Note (optional)
                      </label>
                      <input
                        id="manual-sku-notes"
                        type="text"
                        className="form-control form-control-sm"
                        maxLength={500}
                        placeholder="Guidance note for report users..."
                        value={manualNotes}
                        onChange={(e) => setManualNotes(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowAddModal(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm menuitem-generate-btn"
                    disabled={saving || !manualItemNumber.trim() || !manualCampaignName.trim()}
                  >
                    {saving ? 'Saving...' : 'Add Campaign Tag'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
