import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Megaphone,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Store,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { StoreSearchSelect, type StoreSearchOption } from '../../components/common/StoreSearchSelect';
import { useAuth } from '../auth/AuthContext';

export const ANNOUNCEMENT_CATEGORIES = [
  'Announcement',
  'System Update',
  'Policy',
  'Advisory',
  'Maintenance',
  'Promos',
] as const;

export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

export interface AnnouncementRecord {
  announcementId: number;
  title: string;
  message: string;
  category: string;
  versionTag: string | null;
  isPinned: boolean;
  isActive: boolean;
  locationName: string | null;
  authorName: string;
  authorRole: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  canEdit: boolean;
}

interface AnnouncementSummary {
  total: number;
  active: number;
  pinned: number;
  globalActive: number;
}

export const ANNOUNCEMENTS_CHANGED_EVENT = 'oracle:announcements-changed';

export function getAnnouncementCategoryClass(category: string): string {
  switch (category.trim().toLowerCase()) {
    case 'system update':
      return 'ann-cat-badge is-update';
    case 'policy':
      return 'ann-cat-badge is-policy';
    case 'advisory':
      return 'ann-cat-badge is-advisory';
    case 'maintenance':
      return 'ann-cat-badge is-maintenance';
    case 'promos':
      return 'ann-cat-badge is-promos';
    default:
      return 'ann-cat-badge is-announcement';
  }
}

export function formatAnnouncementDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const normalized = value.endsWith('Z') ? value.slice(0, 19) : value;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const PREVIEW_CHAR_LIMIT = 320;

export function AnnouncementsPage() {
  const { token, user } = useAuth();

  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [stores, setStores] = useState<StoreSearchOption[]>([]);
  const [canTargetAllStores, setCanTargetAllStores] = useState<boolean>(
    user?.access !== 'Area Manager'
  );
  const [summary, setSummary] = useState<AnnouncementSummary>({
    total: 0,
    active: 0,
    pinned: 0,
    globalActive: 0,
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'store'>('all');
  const [storeFilter, setStoreFilter] = useState<string>('ALL');

  // Expanded cards & busy state
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [mutatingId, setMutatingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AnnouncementRecord | null>(null);

  // Modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<AnnouncementRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState<AnnouncementCategory>('Announcement');
  const [formVersionTag, setFormVersionTag] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [formIsPinned, setFormIsPinned] = useState(false);
  const [formIsActive, setFormIsActive] = useState(true);
  const [formTargetAll, setFormTargetAll] = useState(true);
  const [formSelectedStores, setFormSelectedStores] = useState<string[]>([]);
  const [formEditLocation, setFormEditLocation] = useState<string>('');
  const [storePickerSearch, setStorePickerSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Debounce text search
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Load scoped stores once
  useEffect(() => {
    if (!token) return;
    let active = true;
    fetch('/api/announcements/stores', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Failed'))))
      .then((data) => {
        if (active && Array.isArray(data.stores)) {
          setStores(data.stores as StoreSearchOption[]);
        }
      })
      .catch(() => {
        if (active) setStores([]);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const loadAnnouncements = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (scopeFilter === 'global') {
        params.set('scope', 'global');
      } else if (scopeFilter === 'store') {
        if (storeFilter && storeFilter !== 'ALL') {
          params.set('locationName', storeFilter);
        } else {
          params.set('scope', 'store');
        }
      }

      const qs = params.toString();
      const res = await fetch(`/api/announcements${qs ? `?${qs}` : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data.error || 'Failed to load announcements.');
        return;
      }

      setAnnouncements(Array.isArray(data.announcements) ? data.announcements : []);
      if (typeof data.canTargetAllStores === 'boolean') {
        setCanTargetAllStores(data.canTargetAllStores);
      }
      if (data.summary) {
        setSummary({
          total: Number(data.summary.total ?? 0),
          active: Number(data.summary.active ?? 0),
          pinned: Number(data.summary.pinned ?? 0),
          globalActive: Number(data.summary.globalActive ?? 0),
        });
      }
    } catch {
      setLoadError('Network error while loading announcements.');
    } finally {
      setLoading(false);
    }
  }, [token, debouncedSearch, categoryFilter, statusFilter, scopeFilter, storeFilter]);

  useEffect(() => {
    void loadAnnouncements();
  }, [loadAnnouncements]);

  // Close modal on Escape key
  useEffect(() => {
    if (!modalMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setModalMode(null);
        setEditingItem(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [modalMode, submitting]);

  const filteredPickerStores = useMemo(() => {
    const q = storePickerSearch.trim().toLowerCase();
    if (!q) return stores;
    return stores.filter(
      (s) =>
        s.LOCATIONNAME.toLowerCase().includes(q) ||
        String(s.ORGLOCATIONREF ?? '').toLowerCase().includes(q)
    );
  }, [stores, storePickerSearch]);

  function notifyChanged() {
    window.dispatchEvent(new CustomEvent(ANNOUNCEMENTS_CHANGED_EVENT));
  }

  function openCreateModal() {
    setFeedback(null);
    setFormError(null);
    setEditingItem(null);
    setFormTitle('');
    setFormCategory('Announcement');
    setFormVersionTag('');
    setFormMessage('');
    setFormIsPinned(false);
    setFormIsActive(true);
    setFormTargetAll(canTargetAllStores);
    setFormSelectedStores([]);
    setStorePickerSearch('');
    setModalMode('create');
  }

  function openEditModal(item: AnnouncementRecord) {
    setFeedback(null);
    setFormError(null);
    setEditingItem(item);
    setFormTitle(item.title);
    const presetMatch = ANNOUNCEMENT_CATEGORIES.find(
      (c) => c.toLowerCase() === item.category.trim().toLowerCase()
    );
    setFormCategory(presetMatch ?? 'Announcement');
    setFormVersionTag(item.versionTag ?? '');
    setFormMessage(item.message);
    setFormIsPinned(item.isPinned);
    setFormIsActive(item.isActive);
    setFormTargetAll(item.locationName === null);
    setFormEditLocation(item.locationName ?? (stores[0]?.LOCATIONNAME ?? ''));
    setStorePickerSearch('');
    setModalMode('edit');
  }

  function closeModal() {
    if (submitting) return;
    setModalMode(null);
    setEditingItem(null);
    setFormError(null);
  }

  function toggleSelectedStore(locationName: string) {
    setFormSelectedStores((prev) =>
      prev.includes(locationName)
        ? prev.filter((name) => name !== locationName)
        : [...prev, locationName]
    );
  }

  function selectAllVisibleStores() {
    setFormSelectedStores((prev) => {
      const next = new Set(prev);
      for (const s of filteredPickerStores) next.add(s.LOCATIONNAME);
      return Array.from(next);
    });
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!token || submitting) return;

    const trimmedTitle = formTitle.trim();
    const trimmedMessage = formMessage.trim();
    const trimmedVersion = formVersionTag.trim();

    if (!trimmedTitle) {
      setFormError('Title is required.');
      return;
    }
    if (!trimmedMessage) {
      setFormError('Message is required.');
      return;
    }

    if (modalMode === 'create') {
      if (!formTargetAll && formSelectedStores.length === 0) {
        setFormError(
          canTargetAllStores
            ? 'Select All Stores or choose at least one target store.'
            : 'Choose at least one assigned store.'
        );
        return;
      }
    } else if (modalMode === 'edit') {
      if (!formTargetAll && !formEditLocation.trim()) {
        setFormError('Select a target store.');
        return;
      }
    }

    setSubmitting(true);
    setFormError(null);

    try {
      if (modalMode === 'create') {
        const res = await fetch('/api/announcements', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: trimmedTitle,
            message: trimmedMessage,
            category: formCategory,
            versionTag: trimmedVersion || null,
            isPinned: formIsPinned,
            isActive: formIsActive,
            targetAllStores: canTargetAllStores && formTargetAll,
            targetStores: canTargetAllStores && formTargetAll ? [] : formSelectedStores,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFormError(data.error || 'Failed to post announcement.');
          return;
        }
        setModalMode(null);
        setFeedback({ type: 'success', message: data.message || 'Announcement posted.' });
        notifyChanged();
        await loadAnnouncements();
      } else if (modalMode === 'edit' && editingItem) {
        const res = await fetch(`/api/announcements/${editingItem.announcementId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: trimmedTitle,
            message: trimmedMessage,
            category: formCategory,
            versionTag: trimmedVersion || null,
            isPinned: formIsPinned,
            isActive: formIsActive,
            locationName: canTargetAllStores && formTargetAll ? null : formEditLocation.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFormError(data.error || 'Failed to update announcement.');
          return;
        }
        setModalMode(null);
        setEditingItem(null);
        setFeedback({ type: 'success', message: data.message || 'Announcement updated.' });
        notifyChanged();
        await loadAnnouncements();
      }
    } catch {
      setFormError('Network error while saving announcement.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickToggle(
    item: AnnouncementRecord,
    patch: { isPinned?: boolean; isActive?: boolean }
  ) {
    if (!token || mutatingId !== null) return;
    setMutatingId(item.announcementId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/announcements/${item.announcementId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'error', message: data.error || 'Failed to update announcement.' });
        return;
      }
      notifyChanged();
      await loadAnnouncements();
    } catch {
      setFeedback({ type: 'error', message: 'Network error while updating announcement.' });
    } finally {
      setMutatingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!token || !deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setMutatingId(target.announcementId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/announcements/${target.announcementId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'error', message: data.error || 'Failed to delete announcement.' });
        return;
      }
      setFeedback({ type: 'success', message: `Deleted "${target.title}".` });
      notifyChanged();
      await loadAnnouncements();
    } catch {
      setFeedback({ type: 'error', message: 'Network error while deleting announcement.' });
    } finally {
      setMutatingId(null);
    }
  }

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    categoryFilter !== 'ALL' ||
    statusFilter !== 'all' ||
    scopeFilter !== 'all';

  function resetFilters() {
    setSearchQuery('');
    setCategoryFilter('ALL');
    setStatusFilter('all');
    setScopeFilter('all');
    setStoreFilter('ALL');
  }

  return (
    <div className="container-fluid p-0">
      {/* Header Banner */}
      <section className="card border rounded-4 p-4 mb-4 shadow-sm bg-white">
        <div className="d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
          <div>
            <div
              className="text-uppercase fw-bold small mb-1"
              style={{ color: 'var(--brand-orange)', letterSpacing: '0.06em' }}
            >
              Communications
            </div>
            <h2 className="h4 fw-bold mb-1">Store Announcements</h2>
            <p className="text-secondary small mb-0">
              {canTargetAllStores
                ? 'Broadcast operational advisories, system updates, policies, and promos across all stores or targeted locations.'
                : 'View company-wide announcements and publish store-specific updates for your assigned locations.'}
            </p>
          </div>

          <div className="d-flex align-items-center gap-2 flex-wrap">
            <button
              type="button"
              className="btn btn-light border btn-sm d-inline-flex align-items-center gap-2 px-3 py-2"
              onClick={() => void loadAnnouncements()}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm d-inline-flex align-items-center gap-2 px-3 py-2 fw-semibold"
              onClick={openCreateModal}
              disabled={!canTargetAllStores && stores.length === 0}
              title={
                !canTargetAllStores && stores.length === 0
                  ? 'No stores are assigned to your account'
                  : 'Create a new store announcement'
              }
            >
              <Plus size={16} />
              <span>New Announcement</span>
            </button>
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="row g-3 mb-4">
        <div className="col-6 col-xl-3">
          <div className="card border rounded-4 h-100 shadow-sm bg-white">
            <div className="card-body d-flex align-items-center gap-3 py-3">
              <div
                className="flex-shrink-0 d-flex align-items-center justify-content-center rounded-3"
                style={{ width: 42, height: 42, background: 'var(--brand-orange-soft)' }}
              >
                <Megaphone size={19} style={{ color: 'var(--brand-orange)' }} />
              </div>
              <div className="min-w-0">
                <small className="text-secondary d-block">Total Posts</small>
                <div className="fs-4 fw-bold lh-sm ann-tabular">{summary.total}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="col-6 col-xl-3">
          <div className="card border rounded-4 h-100 shadow-sm bg-white">
            <div className="card-body d-flex align-items-center gap-3 py-3">
              <div
                className="flex-shrink-0 d-flex align-items-center justify-content-center rounded-3"
                style={{ width: 42, height: 42, background: 'rgba(16, 185, 129, 0.12)' }}
              >
                <CheckCircle2 size={19} className="text-success" />
              </div>
              <div className="min-w-0">
                <small className="text-secondary d-block">Active Live</small>
                <div className="fs-4 fw-bold lh-sm ann-tabular">{summary.active}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="col-6 col-xl-3">
          <div className="card border rounded-4 h-100 shadow-sm bg-white">
            <div className="card-body d-flex align-items-center gap-3 py-3">
              <div
                className="flex-shrink-0 d-flex align-items-center justify-content-center rounded-3"
                style={{ width: 42, height: 42, background: 'rgba(245, 158, 11, 0.14)' }}
              >
                <Pin size={19} className="text-warning" />
              </div>
              <div className="min-w-0">
                <small className="text-secondary d-block">Pinned Active</small>
                <div className="fs-4 fw-bold lh-sm ann-tabular">{summary.pinned}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="col-6 col-xl-3">
          <div className="card border rounded-4 h-100 shadow-sm bg-white">
            <div className="card-body d-flex align-items-center gap-3 py-3">
              <div
                className="flex-shrink-0 d-flex align-items-center justify-content-center rounded-3"
                style={{ width: 42, height: 42, background: 'rgba(59, 130, 246, 0.12)' }}
              >
                <Globe size={19} className="text-info" />
              </div>
              <div className="min-w-0">
                <small className="text-secondary d-block">All-Stores Active</small>
                <div className="fs-4 fw-bold lh-sm ann-tabular">{summary.globalActive}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feedback alert */}
      {feedback && (
        <div
          className={`alert ${
            feedback.type === 'success' ? 'alert-success' : 'alert-danger'
          } d-flex align-items-center justify-content-between gap-2 rounded-3 py-2 px-3 mb-3 small`}
          role="status"
        >
          <div className="d-flex align-items-center gap-2">
            {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            className="btn-close btn-sm"
            aria-label="Dismiss"
            onClick={() => setFeedback(null)}
          />
        </div>
      )}

      {/* Filter Toolbar */}
      <section className="card border rounded-4 p-3 mb-4 shadow-sm bg-white">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-4 col-xl-4">
            <label htmlFor="ann-search" className="form-label small fw-semibold text-secondary mb-1">
              Search
            </label>
            <div className="input-group input-group-sm">
              <span className="input-group-text bg-transparent">
                <Search size={14} className="text-secondary" />
              </span>
              <input
                id="ann-search"
                type="text"
                className="form-control"
                placeholder="Title, message, author, version, store..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="col-6 col-md-3 col-xl-2">
            <label htmlFor="ann-category" className="form-label small fw-semibold text-secondary mb-1">
              Category
            </label>
            <select
              id="ann-category"
              className="form-select form-select-sm"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All Categories</option>
              {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="col-6 col-md-2 col-xl-2">
            <label htmlFor="ann-status" className="form-label small fw-semibold text-secondary mb-1">
              Status
            </label>
            <select
              id="ann-status"
              className="form-select form-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
          </div>

          <div className="col-12 col-md-3 col-xl-2">
            <label htmlFor="ann-scope" className="form-label small fw-semibold text-secondary mb-1">
              Target Scope
            </label>
            <select
              id="ann-scope"
              className="form-select form-select-sm"
              value={scopeFilter}
              onChange={(e) => {
                const next = e.target.value as 'all' | 'global' | 'store';
                setScopeFilter(next);
                if (next !== 'store') setStoreFilter('ALL');
              }}
            >
              <option value="all">All Visible</option>
              <option value="global">All Stores (Global)</option>
              <option value="store">Specific Store</option>
            </select>
          </div>

          {scopeFilter === 'store' ? (
            <div className="col-12 col-xl-2">
              <label htmlFor="ann-store-filter" className="form-label small fw-semibold text-secondary mb-1">
                Store
              </label>
              <StoreSearchSelect
                id="ann-store-filter"
                stores={stores}
                value={storeFilter}
                onChange={setStoreFilter}
                includeAllOption
                allOptionLabel="All Targeted Stores"
                inputClassName="form-select form-select-sm"
              />
            </div>
          ) : (
            hasActiveFilters && (
              <div className="col-12 col-xl-2 d-flex justify-content-xl-end">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary w-100 w-xl-auto"
                  onClick={resetFilters}
                >
                  Reset Filters
                </button>
              </div>
            )
          )}
        </div>
      </section>

      {/* Announcement List */}
      {loadError ? (
        <div className="card border rounded-4 p-5 text-center shadow-sm bg-white">
          <AlertCircle size={32} className="text-danger mx-auto mb-2" />
          <h6 className="fw-bold mb-1">Could not load announcements</h6>
          <p className="text-secondary small mb-3">{loadError}</p>
          <div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void loadAnnouncements()}
            >
              Try Again
            </button>
          </div>
        </div>
      ) : loading && announcements.length === 0 ? (
        <div className="card border rounded-4 p-5 text-center shadow-sm bg-white">
          <div className="spinner-border spinner-border-sm text-primary mx-auto mb-2" role="status" />
          <div className="small text-secondary">Loading store announcements...</div>
        </div>
      ) : announcements.length === 0 ? (
        <div className="card border rounded-4 p-5 text-center shadow-sm bg-white">
          <Megaphone size={34} className="text-secondary mx-auto mb-2 opacity-50" />
          <h6 className="fw-bold mb-1">
            {hasActiveFilters ? 'No matching announcements' : 'No announcements posted yet'}
          </h6>
          <p className="text-secondary small mb-3">
            {hasActiveFilters
              ? 'Adjust your search or filter criteria to see more posts.'
              : 'Create your first announcement to broadcast updates to stores.'}
          </p>
          <div className="d-flex justify-content-center gap-2">
            {hasActiveFilters && (
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={resetFilters}>
                Clear Filters
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
              onClick={openCreateModal}
              disabled={!canTargetAllStores && stores.length === 0}
            >
              <Plus size={15} />
              <span>New Announcement</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="d-flex flex-column gap-3">
          {announcements.map((item) => {
            const isLong = item.message.length > PREVIEW_CHAR_LIMIT;
            const expanded = Boolean(expandedIds[item.announcementId]);
            const displayMessage =
              isLong && !expanded
                ? `${item.message.slice(0, PREVIEW_CHAR_LIMIT).trimEnd()}...`
                : item.message;
            const busy = mutatingId === item.announcementId;

            return (
              <article
                key={item.announcementId}
                className={`card border rounded-4 shadow-sm bg-white ann-card ${
                  item.isPinned ? 'is-pinned' : ''
                } ${!item.isActive ? 'is-inactive' : ''}`}
              >
                <div className="card-body p-3 p-lg-4">
                  {/* Top Badges & Action Row */}
                  <div className="d-flex flex-column flex-md-row align-items-md-start justify-content-between gap-2 mb-2">
                    <div className="d-flex align-items-center flex-wrap gap-2">
                      {item.isPinned && (
                        <span className="ann-pin-badge" title="Pinned to top">
                          <Pin size={12} />
                          <span>Pinned</span>
                        </span>
                      )}

                      <span className={getAnnouncementCategoryClass(item.category)}>
                        {item.category}
                      </span>

                      {item.versionTag && (
                        <span className="ann-version-badge">
                          <Tag size={11} />
                          <span>{item.versionTag}</span>
                        </span>
                      )}

                      <span
                        className={`ann-target-badge ${
                          item.locationName === null ? 'is-global' : 'is-store'
                        }`}
                      >
                        {item.locationName === null ? (
                          <>
                            <Globe size={12} />
                            <span>All Stores</span>
                          </>
                        ) : (
                          <>
                            <Store size={12} />
                            <span>{item.locationName}</span>
                          </>
                        )}
                      </span>

                      <span
                        className={`ann-status-badge ${item.isActive ? 'is-active' : 'is-inactive'}`}
                      >
                        {item.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <div className="d-flex align-items-center gap-1 flex-shrink-0">
                      {item.canEdit ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-light border ann-icon-btn"
                            onClick={() =>
                              void handleQuickToggle(item, { isPinned: !item.isPinned })
                            }
                            disabled={busy}
                            title={item.isPinned ? 'Unpin announcement' : 'Pin to top'}
                            aria-label={item.isPinned ? 'Unpin announcement' : 'Pin to top'}
                          >
                            {item.isPinned ? <PinOff size={14} /> : <Pin size={14} />}
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm btn-light border ann-icon-btn"
                            onClick={() =>
                              void handleQuickToggle(item, { isActive: !item.isActive })
                            }
                            disabled={busy}
                            title={item.isActive ? 'Deactivate announcement' : 'Activate announcement'}
                            aria-label={
                              item.isActive ? 'Deactivate announcement' : 'Activate announcement'
                            }
                          >
                            {item.isActive ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm btn-light border ann-icon-btn"
                            onClick={() => openEditModal(item)}
                            disabled={busy}
                            title="Edit announcement"
                            aria-label="Edit announcement"
                          >
                            <Pencil size={14} />
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm btn-light border text-danger ann-icon-btn"
                            onClick={() => setDeleteTarget(item)}
                            disabled={busy}
                            title="Delete announcement"
                            aria-label="Delete announcement"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : (
                        <span
                          className="ann-readonly-tag"
                          title="Only the original author or an Administrator can edit or delete this post"
                        >
                          <Lock size={12} />
                          <span>Read-only</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Title & Message */}
                  <h3 className="h6 fw-bold mb-2">{item.title}</h3>
                  <div className="ann-message-body text-secondary small mb-2">{displayMessage}</div>

                  {isLong && (
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1 mb-2"
                      style={{ color: 'var(--brand-orange)' }}
                      onClick={() =>
                        setExpandedIds((prev) => ({
                          ...prev,
                          [item.announcementId]: !prev[item.announcementId],
                        }))
                      }
                    >
                      {expanded ? (
                        <>
                          <ChevronUp size={14} />
                          <span>Show less</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown size={14} />
                          <span>Read full announcement</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* Footer Metadata */}
                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-2 border-top small text-secondary">
                    <div className="d-flex align-items-center flex-wrap gap-2">
                      <span>
                        Posted by <strong className="text-body">{item.authorName}</strong>
                        {item.authorRole ? ` (${item.authorRole})` : ''}
                      </span>
                      <span className="opacity-50">•</span>
                      <span className="d-inline-flex align-items-center gap-1">
                        <Clock size={12} />
                        <span>{formatAnnouncementDateTime(item.createdAt)}</span>
                      </span>
                    </div>

                    <div className="d-flex align-items-center gap-2">
                      {item.updatedAt && (
                        <span>Updated {formatAnnouncementDateTime(item.updatedAt)}</span>
                      )}
                      <span className="ann-id-chip ann-tabular">#{item.announcementId}</span>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalMode && (
        <div
          className="modal fade show d-block ann-modal-backdrop"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ann-modal-title"
        >
          <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable ann-modal-dialog">
            <form
              className="modal-content ann-modal-content border-0 rounded-4 shadow-lg"
              onSubmit={handleSave}
            >
              <div className="modal-header border-bottom px-3 px-sm-4 py-2 flex-shrink-0">
                <div>
                  <h5 id="ann-modal-title" className="modal-title h6 fw-bold mb-0">
                    {modalMode === 'create'
                      ? 'Post Store Announcement'
                      : `Edit Announcement #${editingItem?.announcementId}`}
                  </h5>
                  <small className="text-secondary">
                    {modalMode === 'create'
                      ? 'Publish updates, advisories, or promos directly to stores.'
                      : 'Changes update this announcement record and refresh its updated timestamp.'}
                  </small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  onClick={closeModal}
                  disabled={submitting}
                />
              </div>

              <div className="modal-body px-3 px-sm-4 py-3 ann-modal-body">
                {formError && (
                  <div className="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 small mb-2">
                    <AlertCircle size={15} className="flex-shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="mb-2">
                  <div className="d-flex align-items-baseline justify-content-between mb-1">
                    <label htmlFor="ann-form-title" className="form-label small fw-semibold mb-0">
                      Title <span className="text-danger">*</span>
                    </label>
                    <small className="text-secondary ann-tabular">{formTitle.length}/200</small>
                  </div>
                  <input
                    id="ann-form-title"
                    type="text"
                    className="form-control form-control-sm"
                    maxLength={200}
                    required
                    placeholder="e.g., Holiday Bundle Promo Mechanics — Effective Dec 5"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                  />
                </div>

                <div className="row g-2 mb-2">
                  <div className="col-12 col-sm-7">
                    <label htmlFor="ann-form-cat" className="form-label small fw-semibold mb-1">
                      Category <span className="text-danger">*</span>
                    </label>
                    <select
                      id="ann-form-cat"
                      className="form-select form-select-sm"
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as AnnouncementCategory)}
                    >
                      {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-12 col-sm-5">
                    <label htmlFor="ann-form-ver" className="form-label small fw-semibold mb-1">
                      Version Tag <span className="text-secondary fw-normal">(Optional)</span>
                    </label>
                    <input
                      id="ann-form-ver"
                      type="text"
                      className="form-control form-control-sm"
                      maxLength={30}
                      placeholder="e.g., v2.4.0"
                      value={formVersionTag}
                      onChange={(e) => setFormVersionTag(e.target.value)}
                    />
                  </div>
                </div>

                {/* Target Audience */}
                <div className="mb-2">
                  <label className="form-label small fw-semibold mb-1">
                    Target Stores <span className="text-danger">*</span>
                  </label>

                  {canTargetAllStores && (
                    <div className="d-flex gap-2 mb-2">
                      <button
                        type="button"
                        className={`btn btn-sm flex-grow-1 d-inline-flex align-items-center justify-content-center gap-2 ${
                          formTargetAll ? 'btn-primary' : 'btn-light border'
                        }`}
                        onClick={() => setFormTargetAll(true)}
                      >
                        <Globe size={14} />
                        <span>All Stores (Global)</span>
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm flex-grow-1 d-inline-flex align-items-center justify-content-center gap-2 ${
                          !formTargetAll ? 'btn-primary' : 'btn-light border'
                        }`}
                        onClick={() => setFormTargetAll(false)}
                      >
                        <Store size={14} />
                        <span>
                          {modalMode === 'create' ? 'Specific Stores' : 'Single Store'}
                        </span>
                      </button>
                    </div>
                  )}

                  {!canTargetAllStores && (
                    <div className="small text-secondary mb-2">
                      Area Manager scope: select from your assigned stores ({stores.length}).
                    </div>
                  )}

                  {(!canTargetAllStores || !formTargetAll) && modalMode === 'create' && (
                    <div className="ann-store-picker border rounded-3 p-2">
                      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                        <div className="input-group input-group-sm" style={{ maxWidth: 240 }}>
                          <span className="input-group-text bg-transparent">
                            <Search size={13} />
                          </span>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="Filter stores..."
                            value={storePickerSearch}
                            onChange={(e) => setStorePickerSearch(e.target.value)}
                          />
                        </div>

                        <div className="d-flex align-items-center gap-2">
                          <span className="badge text-bg-secondary ann-tabular">
                            {formSelectedStores.length} selected
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-link p-0 text-decoration-none small"
                            onClick={selectAllVisibleStores}
                          >
                            Select all{storePickerSearch ? ' filtered' : ''}
                          </button>
                          {formSelectedStores.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-link p-0 text-decoration-none text-danger small"
                              onClick={() => setFormSelectedStores([])}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="ann-store-picker-list">
                        {filteredPickerStores.length === 0 ? (
                          <div className="text-center text-secondary small py-3">
                            No matching active stores.
                          </div>
                        ) : (
                          filteredPickerStores.map((store) => {
                            const checked = formSelectedStores.includes(store.LOCATIONNAME);
                            return (
                              <label
                                key={store.LOCATIONID}
                                className={`ann-store-option ${checked ? 'is-selected' : ''}`}
                              >
                                <input
                                  type="checkbox"
                                  className="form-check-input m-0"
                                  checked={checked}
                                  onChange={() => toggleSelectedStore(store.LOCATIONNAME)}
                                />
                                <span className="fw-medium small">{store.LOCATIONNAME}</span>
                                <span className="text-secondary small ms-auto">
                                  {store.ORGLOCATIONREF}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>

                      {formSelectedStores.length > 1 && (
                        <div className="small text-secondary mt-2 px-1">
                          Will create <strong>{formSelectedStores.length}</strong> store-targeted
                          rows (one per selected store) in a single transaction.
                        </div>
                      )}
                    </div>
                  )}

                  {(!canTargetAllStores || !formTargetAll) && modalMode === 'edit' && (
                    <StoreSearchSelect
                      id="ann-edit-store"
                      stores={stores}
                      value={formEditLocation}
                      onChange={setFormEditLocation}
                      inputClassName="form-select form-select-sm"
                      placeholder="Select target store..."
                    />
                  )}
                </div>

                {/* Message */}
                <div className="mb-2">
                  <div className="d-flex align-items-baseline justify-content-between mb-1">
                    <label htmlFor="ann-form-message" className="form-label small fw-semibold mb-0">
                      Message <span className="text-danger">*</span>
                    </label>
                    <small className="text-secondary ann-tabular">
                      {formMessage.length.toLocaleString()}/20,000
                    </small>
                  </div>
                  <textarea
                    id="ann-form-message"
                    className="form-control form-control-sm ann-message-textarea"
                    rows={4}
                    required
                    maxLength={20000}
                    placeholder="Write the full announcement details for store teams..."
                    value={formMessage}
                    onChange={(e) => setFormMessage(e.target.value)}
                  />
                </div>

                {/* Flags */}
                <div className="d-flex flex-wrap gap-3 pt-1">
                  <div className="form-check form-switch mb-0">
                    <input
                      id="ann-form-pinned"
                      type="checkbox"
                      className="form-check-input"
                      checked={formIsPinned}
                      onChange={(e) => setFormIsPinned(e.target.checked)}
                    />
                    <label htmlFor="ann-form-pinned" className="form-check-label small fw-medium">
                      Pin to top of store feed
                    </label>
                  </div>

                  <div className="form-check form-switch mb-0">
                    <input
                      id="ann-form-active"
                      type="checkbox"
                      className="form-check-input"
                      checked={formIsActive}
                      onChange={(e) => setFormIsActive(e.target.checked)}
                    />
                    <label htmlFor="ann-form-active" className="form-check-label small fw-medium">
                      Active (visible to stores)
                    </label>
                  </div>
                </div>
              </div>

              <div className="modal-footer border-top px-3 px-sm-4 py-2 d-flex justify-content-end gap-2 flex-shrink-0">
                <button
                  type="button"
                  className="btn btn-sm btn-light border px-3"
                  onClick={closeModal}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-primary px-4 fw-semibold"
                  disabled={submitting}
                >
                  {submitting
                    ? 'Saving...'
                    : modalMode === 'create'
                      ? !formTargetAll && formSelectedStores.length > 1
                        ? `Post to ${formSelectedStores.length} Stores`
                        : 'Post Announcement'
                      : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete announcement?"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" (${
                deleteTarget.locationName ?? 'All Stores'
              })? This cannot be undone.`
            : ''
        }
        confirmText="Delete"
        cancelText="Cancel"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
