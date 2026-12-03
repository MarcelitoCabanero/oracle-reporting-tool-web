import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Store,
  UserPlus,
  Users,
} from 'lucide-react';
import { ALL_MODULE_KEYS, useAuth, type ModuleKey, type User } from '../auth/AuthContext';

type DashboardRole = User['access'];

interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  section: 'Dashboard' | 'Reports' | 'Marketing' | 'Finance' | 'Communications';
  description: string;
}

interface AdminStoreRecord {
  locationId: number;
  locationName: string;
  orgLocationRef: string;
  areaManagerId: number | null;
  areaManagerName: string | null;
}

interface AdminUserRecord {
  locationId: number;
  locationName: string;
  orgLocationRef: string;
  username: string;
  access: DashboardRole;
  isActive: boolean;
  hasCustomModules: boolean;
  allowedModules: ModuleKey[];
  modulesUpdatedAt: string | null;
  assignedStoreCount: number;
}

const DEFAULT_ROLES: DashboardRole[] = [
  'admin',
  'Executive',
  'Operation Manager',
  'Area Manager',
  'Department',
];

const SECTION_ORDER: Array<ModuleDefinition['section']> = [
  'Dashboard',
  'Reports',
  'Marketing',
  'Finance',
  'Communications',
];

function roleBadgeClass(role: DashboardRole): string {
  switch (role) {
    case 'admin':
      return 'admin-role-badge is-admin';
    case 'Executive':
      return 'admin-role-badge is-executive';
    case 'Operation Manager':
      return 'admin-role-badge is-ops';
    case 'Area Manager':
      return 'admin-role-badge is-area';
    default:
      return 'admin-role-badge is-dept';
  }
}

function sameModuleSet(a: readonly ModuleKey[], b: readonly ModuleKey[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

function sameNumberSet(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

export function UserManagementPage() {
  const { user: currentUser, token } = useAuth();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [stores, setStores] = useState<AdminStoreRecord[]>([]);
  const [modules, setModules] = useState<ModuleDefinition[]>([]);
  const [roles, setRoles] = useState<DashboardRole[]>(DEFAULT_ROLES);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  // Selected user, panel tab & draft states
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [rightPanelTab, setRightPanelTab] = useState<'modules' | 'stores'>('modules');
  const [draftModules, setDraftModules] = useState<ModuleKey[]>([]);
  const [savingModules, setSavingModules] = useState(false);
  const [moduleFeedback, setModuleFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Store assignment state (Area Manager only)
  const [draftStoreIds, setDraftStoreIds] = useState<number[]>([]);
  const [storeSearch, setStoreSearch] = useState('');
  const [storeScopeFilter, setStoreScopeFilter] = useState<'ALL' | 'ASSIGNED' | 'UNASSIGNED'>('ALL');
  const [savingStores, setSavingStores] = useState(false);
  const [storeFeedback, setStoreFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editingUser, setEditingUser] = useState<AdminUserRecord | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null);

  const loadDirectory = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch('/api/admin/users', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setLoadError(data.error || 'Failed to load user directory.');
        return;
      }

      const fetchedUsers = Array.isArray(data.users) ? (data.users as AdminUserRecord[]) : [];
      const fetchedStores = Array.isArray(data.stores) ? (data.stores as AdminStoreRecord[]) : [];
      const fetchedModules = Array.isArray(data.modules) ? (data.modules as ModuleDefinition[]) : [];
      const fetchedRoles = Array.isArray(data.roles) ? (data.roles as DashboardRole[]) : DEFAULT_ROLES;

      setUsers(fetchedUsers);
      setStores(fetchedStores);
      setModules(fetchedModules);
      setRoles(fetchedRoles);

      setSelectedUserId((prev) => {
        if (prev !== null && fetchedUsers.some((u) => u.locationId === prev)) {
          return prev;
        }
        return fetchedUsers[0]?.locationId ?? null;
      });
    } catch {
      setLoadError('Network error while loading user accounts.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const selectedUser = useMemo(
    () => users.find((u) => u.locationId === selectedUserId) ?? null,
    [users, selectedUserId]
  );

  const savedStoreIdsForSelected = useMemo(() => {
    if (!selectedUser || selectedUser.access !== 'Area Manager') return [];
    return stores
      .filter((s) => s.areaManagerId === selectedUser.locationId)
      .map((s) => s.locationId);
  }, [selectedUser, stores]);

  // Sync module & store drafts whenever selected user or their saved permissions change
  useEffect(() => {
    if (selectedUser) {
      setDraftModules([...selectedUser.allowedModules]);
      if (selectedUser.access !== 'Area Manager') {
        setRightPanelTab('modules');
      }
    } else {
      setDraftModules([]);
      setRightPanelTab('modules');
    }
    setModuleFeedback(null);
  }, [selectedUser]);

  useEffect(() => {
    setDraftStoreIds([...savedStoreIdsForSelected]);
    setStoreFeedback(null);
  }, [selectedUserId, savedStoreIdsForSelected]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.access !== roleFilter) return false;
      if (statusFilter === 'ACTIVE' && !u.isActive) return false;
      if (statusFilter === 'INACTIVE' && u.isActive) return false;
      if (!q) return true;
      return (
        u.locationName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.access.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const summary = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let custom = 0;
    for (const u of users) {
      if (u.isActive) active++;
      else inactive++;
      if (u.hasCustomModules) custom++;
    }
    return { total: users.length, active, inactive, custom };
  }, [users]);

  const groupedModules = useMemo(() => {
    return SECTION_ORDER.map((section) => ({
      section,
      items: modules.filter((m) => m.section === section),
    })).filter((group) => group.items.length > 0);
  }, [modules]);

  const isModulesDirty = useMemo(() => {
    if (!selectedUser || selectedUser.access === 'admin') return false;
    return !sameModuleSet(draftModules, selectedUser.allowedModules);
  }, [selectedUser, draftModules]);

  const isStoresDirty = useMemo(() => {
    if (!selectedUser || selectedUser.access !== 'Area Manager') return false;
    return !sameNumberSet(draftStoreIds, savedStoreIdsForSelected);
  }, [selectedUser, draftStoreIds, savedStoreIdsForSelected]);

  const storeCounts = useMemo(() => {
    let unassigned = 0;
    for (const s of stores) {
      if (s.areaManagerId === null) unassigned++;
    }
    return { total: stores.length, assigned: draftStoreIds.length, unassigned };
  }, [stores, draftStoreIds]);

  const filteredStores = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    const draftSet = new Set(draftStoreIds);
    return stores.filter((s) => {
      if (storeScopeFilter === 'ASSIGNED' && !draftSet.has(s.locationId)) return false;
      if (storeScopeFilter === 'UNASSIGNED' && s.areaManagerId !== null) return false;
      if (!q) return true;
      return (
        s.locationName.toLowerCase().includes(q) ||
        s.orgLocationRef.toLowerCase().includes(q) ||
        String(s.locationId).includes(q) ||
        (s.areaManagerName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [stores, storeSearch, storeScopeFilter, draftStoreIds]);

  const reassignCount = useMemo(() => {
    if (!selectedUser || selectedUser.access !== 'Area Manager') return 0;
    const draftSet = new Set(draftStoreIds);
    return stores.filter(
      (s) =>
        draftSet.has(s.locationId) &&
        s.areaManagerId !== null &&
        s.areaManagerId !== selectedUser.locationId
    ).length;
  }, [stores, draftStoreIds, selectedUser]);

  function toggleModule(key: ModuleKey) {
    if (!selectedUser || selectedUser.access === 'admin' || savingModules) return;
    setModuleFeedback(null);
    setDraftModules((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }

  function toggleStore(storeId: number) {
    if (!selectedUser || selectedUser.access !== 'Area Manager' || savingStores) return;
    setStoreFeedback(null);
    setDraftStoreIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId]
    );
  }

  async function saveStoreAssignments() {
    if (!selectedUser || selectedUser.access !== 'Area Manager' || !token) return;
    setSavingStores(true);
    setStoreFeedback(null);
    try {
      const response = await fetch(`/api/admin/users/${selectedUser.locationId}/stores`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeIds: draftStoreIds }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setStoreFeedback({
          type: 'error',
          message: data.error || 'Could not update store assignments.',
        });
        return;
      }

      const updatedStores = Array.isArray(data.stores) ? (data.stores as AdminStoreRecord[]) : stores;
      setStores(updatedStores);

      const countsByManager = new Map<number, number>();
      for (const s of updatedStores) {
        if (s.areaManagerId != null) {
          countsByManager.set(s.areaManagerId, (countsByManager.get(s.areaManagerId) ?? 0) + 1);
        }
      }
      setUsers((prev) =>
        prev.map((u) =>
          u.access === 'Area Manager'
            ? { ...u, assignedStoreCount: countsByManager.get(u.locationId) ?? 0 }
            : u
        )
      );

      setStoreFeedback({
        type: 'success',
        message: data.message || 'Store assignments updated.',
      });
    } catch {
      setStoreFeedback({
        type: 'error',
        message: 'Network error while saving store assignments.',
      });
    } finally {
      setSavingStores(false);
    }
  }

  async function saveModuleAccess(allowedModules: ModuleKey[] | null) {
    if (!selectedUser || !token) return;
    setSavingModules(true);
    setModuleFeedback(null);
    try {
      const response = await fetch(`/api/admin/users/${selectedUser.locationId}/modules`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ allowedModules }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setModuleFeedback({
          type: 'error',
          message: data.error || 'Could not update module access.',
        });
        return;
      }

      setUsers((prev) =>
        prev.map((u) =>
          u.locationId === selectedUser.locationId
            ? {
                ...u,
                hasCustomModules: Boolean(data.hasCustomModules),
                allowedModules: Array.isArray(data.allowedModules)
                  ? (data.allowedModules as ModuleKey[])
                  : [...ALL_MODULE_KEYS],
                modulesUpdatedAt: data.modulesUpdatedAt ?? null,
              }
            : u
        )
      );
      setModuleFeedback({
        type: 'success',
        message: data.message || 'Module access updated.',
      });
    } catch {
      setModuleFeedback({
        type: 'error',
        message: 'Network error while saving module access.',
      });
    } finally {
      setSavingModules(false);
    }
  }

  function handleUserSaved(saved: AdminUserRecord, isNew: boolean) {
    setUsers((prev) => {
      const next = isNew
        ? [saved, ...prev]
        : prev.map((item) => (item.locationId === saved.locationId ? saved : item));
      return next.sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.locationName.localeCompare(b.locationName);
      });
    });

    // Keep local store manager labels/links accurate if an Area Manager was renamed or changed role
    if (!isNew) {
      setStores((prev) =>
        prev.map((s) => {
          if (s.areaManagerId !== saved.locationId) return s;
          if (saved.access !== 'Area Manager') {
            return { ...s, areaManagerId: null, areaManagerName: null };
          }
          return { ...s, areaManagerName: saved.locationName };
        })
      );
    }

    setSelectedUserId(saved.locationId);
    setEditorMode(null);
    setEditingUser(null);
  }

  const totalModuleCount = modules.length || ALL_MODULE_KEYS.length;

  return (
    <div className="container-fluid p-0 admin-users-page">
      {/* Top Toolbar & Metrics Strip */}
      <section className="admin-toolbar-card bg-white border rounded-4 p-3 p-lg-4 mb-3 shadow-sm">
        <div className="d-flex flex-column flex-xl-row align-items-xl-center justify-content-between gap-3">
          <div>
            <h2 className="h5 fw-bold mb-1">User Maintenance &amp; Module Access</h2>
            <p className="small text-secondary mb-0">
              Manage dashboard accounts, roles, passwords, and flexible per-user module permissions.
            </p>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <div className="admin-stat-strip" aria-label="User summary">
              <div className="admin-stat-item">
                <span className="admin-stat-label">Total</span>
                <strong className="admin-stat-value">{summary.total}</strong>
              </div>
              <div className="admin-stat-item">
                <span className="admin-stat-label">Active</span>
                <strong className="admin-stat-value text-success">{summary.active}</strong>
              </div>
              <div className="admin-stat-item">
                <span className="admin-stat-label">Inactive</span>
                <strong className="admin-stat-value text-secondary">{summary.inactive}</strong>
              </div>
              <div className="admin-stat-item">
                <span className="admin-stat-label">Custom Access</span>
                <strong className="admin-stat-value">{summary.custom}</strong>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-sm btn-light border d-inline-flex align-items-center gap-1"
              onClick={() => void loadDirectory()}
              disabled={loading}
              title="Refresh user directory"
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1 px-3"
              onClick={() => {
                setEditingUser(null);
                setEditorMode('create');
              }}
            >
              <UserPlus size={15} aria-hidden="true" />
              <span>Add User</span>
            </button>
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="row g-2 mt-3 pt-3 border-top">
          <div className="col-12 col-md-5 col-lg-6">
            <div className="admin-search-wrap">
              <Search size={15} className="admin-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="form-control form-control-sm admin-search-input"
                placeholder="Search by display name, username, or role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search users"
              />
            </div>
          </div>
          <div className="col-6 col-md-4 col-lg-3">
            <select
              className="form-select form-select-sm"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
            >
              <option value="ALL">All Roles</option>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-3 col-lg-3">
            <select
              className="form-select form-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
              aria-label="Filter by status"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active Only</option>
              <option value="INACTIVE">Inactive Only</option>
            </select>
          </div>
        </div>
      </section>

      {loadError && (
        <div className="change-pwd-error-alert mb-3" role="alert">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Split Workspace: User Directory (Left) + Flexible Module Access Matrix (Right) */}
      <div className="row g-3 align-items-start">
        {/* User Directory */}
        <div className="col-12 col-xl-7">
          <div className="card border rounded-4 shadow-sm overflow-hidden">
            <div className="card-header bg-white border-bottom py-3 px-3 px-lg-4 d-flex align-items-center justify-content-between">
              <div className="d-flex align-items-center gap-2">
                <Users size={17} className="text-secondary" aria-hidden="true" />
                <h3 className="h6 fw-bold mb-0">Dashboard Users</h3>
              </div>
              <span className="small text-secondary admin-tabular">
                Showing {filteredUsers.length} of {users.length}
              </span>
            </div>

            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 admin-users-table">
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Role</th>
                    <th scope="col">Modules</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="text-end">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading && users.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-5 text-secondary small">
                        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
                        Loading dashboard accounts...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-5 text-secondary small">
                        No users match the current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((account) => {
                      const isSelected = account.locationId === selectedUserId;
                      const isSelf = account.locationId === currentUser?.locationId;
                      return (
                        <tr
                          key={account.locationId}
                          className={`admin-user-row ${isSelected ? 'is-selected' : ''} ${
                            !account.isActive ? 'is-inactive' : ''
                          }`}
                          onClick={() => setSelectedUserId(account.locationId)}
                        >
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <div className="min-w-0">
                                <div className="fw-semibold small text-truncate d-flex align-items-center gap-1">
                                  <span>{account.locationName}</span>
                                  {isSelf && <span className="admin-self-pill">You</span>}
                                </div>
                                <div className="text-secondary admin-username-sub">@{account.username}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={roleBadgeClass(account.access)}>{account.access}</span>
                          </td>
                          <td>
                            <div className="d-flex flex-wrap align-items-center gap-1">
                              {account.access === 'admin' ? (
                                <span className="admin-module-pill is-admin">Full (Admin)</span>
                              ) : account.hasCustomModules ? (
                                <span className="admin-module-pill is-custom admin-tabular">
                                  {account.allowedModules.length} / {totalModuleCount} Custom
                                </span>
                              ) : (
                                <span className="admin-module-pill is-default">All (Default)</span>
                              )}
                              {account.access === 'Area Manager' && (
                                <span
                                  className={`admin-store-count-pill admin-tabular ${
                                    account.assignedStoreCount > 0 ? 'has-stores' : 'is-empty'
                                  }`}
                                >
                                  <Store size={11} aria-hidden="true" />
                                  <span>
                                    {account.assignedStoreCount}{' '}
                                    {account.assignedStoreCount === 1 ? 'Store' : 'Stores'}
                                  </span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className={`admin-status-badge ${account.isActive ? 'is-active' : 'is-inactive'}`}>
                              <span className="admin-status-dot" aria-hidden="true" />
                              {account.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="text-end" onClick={(e) => e.stopPropagation()}>
                            <div className="d-inline-flex align-items-center gap-1">
                              {account.access === 'Area Manager' && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border admin-icon-action"
                                  title={`Assign stores to ${account.locationName}`}
                                  aria-label={`Assign stores to ${account.locationName}`}
                                  onClick={() => {
                                    setSelectedUserId(account.locationId);
                                    setRightPanelTab('stores');
                                  }}
                                >
                                  <Store size={13} aria-hidden="true" />
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border admin-icon-action"
                                title={`Edit ${account.username}`}
                                aria-label={`Edit ${account.username}`}
                                onClick={() => {
                                  setSelectedUserId(account.locationId);
                                  setEditingUser(account);
                                  setEditorMode('edit');
                                }}
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-light border admin-icon-action"
                                title={`Reset password for ${account.username}`}
                                aria-label={`Reset password for ${account.username}`}
                                onClick={() => {
                                  setSelectedUserId(account.locationId);
                                  setResetTarget(account);
                                }}
                              >
                                <KeyRound size={13} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Flexible Module Access & Area Manager Store Assignment Panel */}
        <div className="col-12 col-xl-5">
          <div className="card border rounded-4 shadow-sm overflow-hidden admin-access-panel">
            <div className="card-header bg-white border-bottom py-3 px-3 px-lg-4">
              <div className="d-flex align-items-start justify-content-between gap-2">
                <div className="d-flex align-items-center gap-2 min-w-0">
                  {selectedUser?.access === 'Area Manager' && rightPanelTab === 'stores' ? (
                    <Store size={18} style={{ color: 'var(--brand-orange)' }} aria-hidden="true" />
                  ) : (
                    <ShieldCheck size={18} style={{ color: 'var(--brand-orange)' }} aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <h3 className="h6 fw-bold mb-0 text-truncate">
                      {selectedUser ? selectedUser.locationName : 'Access & Assignments'}
                    </h3>
                    <div className="small text-secondary text-truncate">
                      {selectedUser
                        ? `@${selectedUser.username} • ${selectedUser.access}`
                        : 'Select a user from the table to configure access'}
                    </div>
                  </div>
                </div>

                {selectedUser && selectedUser.access !== 'admin' && rightPanelTab === 'modules' && (
                  <span className="admin-module-count-badge admin-tabular">
                    {draftModules.length} / {totalModuleCount}
                  </span>
                )}

                {selectedUser && selectedUser.access === 'Area Manager' && rightPanelTab === 'stores' && (
                  <span className="admin-module-count-badge admin-tabular">
                    {draftStoreIds.length} / {stores.length}
                  </span>
                )}
              </div>

              {selectedUser?.access === 'Area Manager' && (
                <div className="admin-panel-tabs mt-3" role="tablist" aria-label="Area Manager settings">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightPanelTab === 'modules'}
                    className={`admin-panel-tab ${rightPanelTab === 'modules' ? 'is-active' : ''}`}
                    onClick={() => setRightPanelTab('modules')}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>Module Access</span>
                    <span className="admin-panel-tab-count admin-tabular">
                      {draftModules.length}/{totalModuleCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightPanelTab === 'stores'}
                    className={`admin-panel-tab ${rightPanelTab === 'stores' ? 'is-active' : ''}`}
                    onClick={() => setRightPanelTab('stores')}
                  >
                    <Store size={14} aria-hidden="true" />
                    <span>Assigned Stores</span>
                    <span className="admin-panel-tab-count admin-tabular">{draftStoreIds.length}</span>
                  </button>
                </div>
              )}
            </div>

            {!selectedUser ? (
              <div className="card-body py-5 text-center text-secondary small">
                Choose a user row on the left to assign reporting modules or Area Manager stores.
              </div>
            ) : selectedUser.access === 'Area Manager' && rightPanelTab === 'stores' ? (
              <>
                <div className="card-body p-3 p-lg-4">
                  <div className="admin-search-wrap mb-2">
                    <Search size={14} className="admin-search-icon" aria-hidden="true" />
                    <input
                      type="search"
                      className="form-control form-control-sm admin-search-input"
                      placeholder="Search active stores by name, ref, or current Area Manager..."
                      value={storeSearch}
                      onChange={(e) => setStoreSearch(e.target.value)}
                      aria-label="Search stores"
                    />
                  </div>

                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                    <div className="d-flex flex-wrap align-items-center gap-1" role="group" aria-label="Filter stores">
                      <button
                        type="button"
                        className={`btn btn-sm admin-store-filter-pill admin-tabular ${
                          storeScopeFilter === 'ALL' ? 'is-active' : ''
                        }`}
                        onClick={() => setStoreScopeFilter('ALL')}
                      >
                        All ({storeCounts.total})
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm admin-store-filter-pill admin-tabular ${
                          storeScopeFilter === 'ASSIGNED' ? 'is-active' : ''
                        }`}
                        onClick={() => setStoreScopeFilter('ASSIGNED')}
                      >
                        Selected ({storeCounts.assigned})
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm admin-store-filter-pill admin-tabular ${
                          storeScopeFilter === 'UNASSIGNED' ? 'is-active' : ''
                        }`}
                        onClick={() => setStoreScopeFilter('UNASSIGNED')}
                      >
                        Unassigned ({storeCounts.unassigned})
                      </button>
                    </div>

                    <div className="d-flex align-items-center gap-1">
                      <button
                        type="button"
                        className="btn btn-sm btn-light border admin-quick-btn"
                        disabled={savingStores || filteredStores.length === 0}
                        onClick={() => {
                          setStoreFeedback(null);
                          setDraftStoreIds((prev) => {
                            const merged = new Set(prev);
                            for (const s of filteredStores) merged.add(s.locationId);
                            return Array.from(merged);
                          });
                        }}
                      >
                        Select Visible
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-light border admin-quick-btn"
                        disabled={savingStores || draftStoreIds.length === 0}
                        onClick={() => {
                          setStoreFeedback(null);
                          setDraftStoreIds([]);
                        }}
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  {storeFeedback && (
                    <div
                      className={`${
                        storeFeedback.type === 'success'
                          ? 'change-pwd-success-box py-2 px-3'
                          : 'change-pwd-error-alert'
                      } mb-3`}
                      role={storeFeedback.type === 'error' ? 'alert' : 'status'}
                    >
                      {storeFeedback.type === 'success' ? (
                        <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="small">{storeFeedback.message}</span>
                    </div>
                  )}

                  {filteredStores.length === 0 ? (
                    <div className="text-center py-4 text-secondary small border rounded-3">
                      {stores.length === 0
                        ? 'No active Store locations found in dbo.dts_location.'
                        : 'No stores match the current filter.'}
                    </div>
                  ) : (
                    <div className="admin-store-checklist">
                      {filteredStores.map((store) => {
                        const checked = draftStoreIds.includes(store.locationId);
                        const ownedByOther =
                          store.areaManagerId !== null && store.areaManagerId !== selectedUser.locationId;
                        const otherOwnerLabel =
                          store.areaManagerName || `AM #${store.areaManagerId}`;
                        return (
                          <label
                            key={store.locationId}
                            className={`admin-module-check-row ${checked ? 'is-checked' : ''}`}
                          >
                            <input
                              type="checkbox"
                              className="form-check-input admin-module-checkbox mt-0"
                              checked={checked}
                              disabled={savingStores}
                              onChange={() => toggleStore(store.locationId)}
                            />
                            <span className="min-w-0 flex-grow-1">
                              <span className="d-block fw-semibold small lh-sm text-truncate">
                                {store.locationName}
                              </span>
                              <span className="d-block admin-module-desc admin-tabular">
                                {store.orgLocationRef} • ID #{store.locationId}
                              </span>
                            </span>
                            {ownedByOther ? (
                              <span
                                className={`admin-store-owner-tag ${
                                  checked ? 'is-reassign' : 'is-other'
                                }`}
                              >
                                {checked ? `Reassign from ${otherOwnerLabel}` : otherOwnerLabel}
                              </span>
                            ) : store.areaManagerId === null && !checked ? (
                              <span className="admin-store-owner-tag is-unassigned">Unassigned</span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="card-footer bg-light border-top py-2 px-3 px-lg-4 d-flex align-items-center justify-content-between gap-2">
                  <span className="small text-secondary">
                    {isStoresDirty
                      ? reassignCount > 0
                        ? `Unsaved changes • ${reassignCount} will be reassigned`
                        : 'Unsaved store changes'
                      : `${savedStoreIdsForSelected.length} store${
                          savedStoreIdsForSelected.length === 1 ? '' : 's'
                        } assigned`}
                  </span>
                  <div className="d-flex align-items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-light border"
                      disabled={!isStoresDirty || savingStores}
                      onClick={() => {
                        setDraftStoreIds([...savedStoreIdsForSelected]);
                        setStoreFeedback(null);
                      }}
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1 px-3"
                      disabled={!isStoresDirty || savingStores}
                      onClick={() => void saveStoreAssignments()}
                    >
                      {savingStores ? (
                        <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                      ) : (
                        <Save size={14} aria-hidden="true" />
                      )}
                      <span>{savingStores ? 'Saving...' : 'Save Stores'}</span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="card-body p-3 p-lg-4">
                  {selectedUser.access === 'admin' ? (
                    <div className="admin-locked-notice mb-3">
                      <Lock size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <div className="fw-semibold small">Full Administrator Access</div>
                        <div className="small">
                          Admin accounts automatically retain access to every reporting module and User Maintenance.
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                      <div className="small text-secondary">
                        Mode:{' '}
                        <strong className="text-dark">
                          {selectedUser.hasCustomModules ? 'Custom Checklist' : 'Default (All Active Modules)'}
                        </strong>
                      </div>
                      <div className="d-flex flex-wrap align-items-center gap-1">
                        <button
                          type="button"
                          className="btn btn-sm btn-light border admin-quick-btn"
                          disabled={savingModules}
                          onClick={() => {
                            setModuleFeedback(null);
                            setDraftModules([...ALL_MODULE_KEYS]);
                          }}
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-light border admin-quick-btn"
                          disabled={savingModules}
                          onClick={() => {
                            setModuleFeedback(null);
                            setDraftModules([]);
                          }}
                        >
                          Clear All
                        </button>
                        {selectedUser.hasCustomModules && (
                          <button
                            type="button"
                            className="btn btn-sm btn-light border admin-quick-btn d-inline-flex align-items-center gap-1"
                            disabled={savingModules}
                            onClick={() => void saveModuleAccess(null)}
                            title="Remove custom overrides and restore default full module access"
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                            <span>Reset Default</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {moduleFeedback && (
                    <div
                      className={`${
                        moduleFeedback.type === 'success'
                          ? 'change-pwd-success-box py-2 px-3'
                          : 'change-pwd-error-alert'
                      } mb-3`}
                      role={moduleFeedback.type === 'error' ? 'alert' : 'status'}
                    >
                      {moduleFeedback.type === 'success' ? (
                        <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="small">{moduleFeedback.message}</span>
                    </div>
                  )}

                  {/* Grouped Module Checkboxes */}
                  <div className="d-flex flex-column gap-3">
                    {groupedModules.map((group) => (
                      <div key={group.section}>
                        <div className="admin-module-section-label mb-2">{group.section}</div>
                        <div className="d-flex flex-column gap-2">
                          {group.items.map((mod) => {
                            const isAdminTarget = selectedUser.access === 'admin';
                            const checked = isAdminTarget || draftModules.includes(mod.key);
                            return (
                              <label
                                key={mod.key}
                                className={`admin-module-check-row ${checked ? 'is-checked' : ''} ${
                                  isAdminTarget ? 'is-disabled' : ''
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  className="form-check-input admin-module-checkbox mt-0"
                                  checked={checked}
                                  disabled={isAdminTarget || savingModules}
                                  onChange={() => toggleModule(mod.key)}
                                />
                                <span className="min-w-0 flex-grow-1">
                                  <span className="d-block fw-semibold small lh-sm">{mod.label}</span>
                                  <span className="d-block admin-module-desc">{mod.description}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {selectedUser.access !== 'admin' && (
                  <div className="card-footer bg-light border-top py-2 px-3 px-lg-4 d-flex align-items-center justify-content-between gap-2">
                    <span className="small text-secondary">
                      {isModulesDirty ? 'Unsaved changes' : 'Permissions up to date'}
                    </span>
                    <div className="d-flex align-items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-light border"
                        disabled={!isModulesDirty || savingModules}
                        onClick={() => {
                          setDraftModules([...selectedUser.allowedModules]);
                          setModuleFeedback(null);
                        }}
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1 px-3"
                        disabled={(!isModulesDirty && selectedUser.hasCustomModules) || savingModules}
                        onClick={() => void saveModuleAccess(draftModules)}
                      >
                        {savingModules ? (
                          <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                        ) : (
                          <Save size={14} aria-hidden="true" />
                        )}
                        <span>{savingModules ? 'Saving...' : 'Save Access'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Create / Edit User Modal */}
      {editorMode && (
        <UserEditorModal
          mode={editorMode}
          user={editingUser}
          currentAdminId={currentUser?.locationId ?? -1}
          roles={roles}
          modules={modules}
          token={token}
          onClose={() => {
            setEditorMode(null);
            setEditingUser(null);
          }}
          onSaved={handleUserSaved}
        />
      )}

      {/* Admin Reset Password Modal */}
      {resetTarget && (
        <AdminResetPasswordModal
          target={resetTarget}
          token={token}
          onClose={() => setResetTarget(null)}
        />
      )}
    </div>
  );
}

interface UserEditorModalProps {
  mode: 'create' | 'edit';
  user: AdminUserRecord | null;
  currentAdminId: number;
  roles: DashboardRole[];
  modules: ModuleDefinition[];
  token: string | null;
  onClose: () => void;
  onSaved: (saved: AdminUserRecord, isNew: boolean) => void;
}

function UserEditorModal({
  mode,
  user,
  currentAdminId,
  roles,
  modules,
  token,
  onClose,
  onSaved,
}: UserEditorModalProps) {
  const isEdit = mode === 'edit' && user !== null;
  const isSelf = isEdit && user.locationId === currentAdminId;

  const [locationName, setLocationName] = useState(isEdit ? user.locationName : '');
  const [username, setUsername] = useState(isEdit ? user.username : '');
  const [role, setRole] = useState<DashboardRole>(isEdit ? user.access : 'Area Manager');
  const [isActive, setIsActive] = useState(isEdit ? user.isActive : true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [initialModules, setInitialModules] = useState<ModuleKey[]>([...ALL_MODULE_KEYS]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onClose]);

  function toggleInitialModule(key: ModuleKey) {
    setInitialModules((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedName = locationName.trim();
    const trimmedUser = username.trim();

    if (trimmedName.length < 1 || trimmedName.length > 50) {
      setError('Display name is required (1–50 characters).');
      return;
    }
    if (trimmedUser.length < 2 || trimmedUser.length > 50 || /\s/.test(trimmedUser)) {
      setError('Username must be 2–50 characters with no spaces.');
      return;
    }
    if (!isEdit && (password.trim().length === 0 || password.length < 6 || password.length > 50)) {
      setError('Initial password must be 6–50 non-blank characters.');
      return;
    }
    if (!token) {
      setError('Session expired. Please sign in again.');
      return;
    }

    setSubmitting(true);
    try {
      const url = isEdit ? `/api/admin/users/${user.locationId}` : '/api/admin/users';
      const method = isEdit ? 'PATCH' : 'POST';
      const payload = isEdit
        ? { locationName: trimmedName, username: trimmedUser, access: role, isActive }
        : {
            locationName: trimmedName,
            username: trimmedUser,
            password,
            access: role,
            isActive,
            allowedModules:
              role === 'admin' || sameModuleSet(initialModules, ALL_MODULE_KEYS)
                ? null
                : initialModules,
          };

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || `Failed to ${isEdit ? 'update' : 'create'} user.`);
        return;
      }

      onSaved(data.user as AdminUserRecord, !isEdit);
    } catch {
      setError('Network error while saving user account.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal fade show d-block change-pwd-backdrop"
      tabIndex={-1}
      onClick={() => !submitting && onClose()}
    >
      <div
        className="modal-dialog modal-dialog-centered admin-editor-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="modal-content border-0 rounded-4 shadow-lg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-editor-title"
        >
          <div className="modal-header border-bottom py-3 px-4">
            <h5 id="admin-user-editor-title" className="modal-title h6 fw-bold mb-0">
              {isEdit ? `Edit User — ${user.username}` : 'Add Dashboard User'}
            </h5>
            <button
              type="button"
              className="btn-close"
              aria-label="Close"
              disabled={submitting}
              onClick={onClose}
            />
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <div className="modal-body px-4 py-3">
              {error && (
                <div className="change-pwd-error-alert mb-3" role="alert">
                  <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="row g-3">
                <div className="col-12 col-sm-6">
                  <label htmlFor="admin-user-name" className="form-label small fw-semibold mb-1">
                    Display Name
                  </label>
                  <input
                    ref={nameInputRef}
                    id="admin-user-name"
                    type="text"
                    className="form-control form-control-sm"
                    value={locationName}
                    onChange={(e) => setLocationName(e.target.value)}
                    placeholder="e.g. Josan"
                    maxLength={50}
                    disabled={submitting}
                  />
                </div>

                <div className="col-12 col-sm-6">
                  <label htmlFor="admin-user-username" className="form-label small fw-semibold mb-1">
                    Username
                  </label>
                  <input
                    id="admin-user-username"
                    type="text"
                    className="form-control form-control-sm"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. josan"
                    maxLength={50}
                    disabled={submitting}
                  />
                </div>

                <div className="col-12 col-sm-6">
                  <label htmlFor="admin-user-role" className="form-label small fw-semibold mb-1">
                    Access Role
                  </label>
                  <select
                    id="admin-user-role"
                    className="form-select form-select-sm"
                    value={role}
                    onChange={(e) => setRole(e.target.value as DashboardRole)}
                    disabled={submitting || isSelf}
                  >
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {isSelf && (
                    <div className="form-text">Your own admin role cannot be removed.</div>
                  )}
                </div>

                <div className="col-12 col-sm-6 d-flex flex-column justify-content-end">
                  <div className="form-check form-switch mb-1">
                    <input
                      id="admin-user-active"
                      type="checkbox"
                      className="form-check-input"
                      checked={isActive}
                      disabled={submitting || isSelf}
                      onChange={(e) => setIsActive(e.target.checked)}
                    />
                    <label htmlFor="admin-user-active" className="form-check-label small fw-semibold">
                      Account Active
                    </label>
                  </div>
                  {isSelf && (
                    <div className="form-text mt-0">You cannot deactivate your own session.</div>
                  )}
                </div>

                {!isEdit && (
                  <div className="col-12">
                    <label htmlFor="admin-user-password" className="form-label small fw-semibold mb-1">
                      Initial Password
                    </label>
                    <div className="change-pwd-input-wrap">
                      <input
                        id="admin-user-password"
                        type={showPassword ? 'text' : 'password'}
                        className="form-control form-control-sm change-pwd-input"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="6–50 characters"
                        maxLength={50}
                        autoComplete="new-password"
                        disabled={submitting}
                      />
                      <button
                        type="button"
                        className="change-pwd-toggle"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        disabled={submitting}
                      >
                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                )}

                {!isEdit && role !== 'admin' && modules.length > 0 && (
                  <div className="col-12">
                    <div className="d-flex align-items-center justify-content-between mb-1">
                      <span className="small fw-semibold">Initial Module Access</span>
                      <span className="small text-secondary admin-tabular">
                        {initialModules.length} / {modules.length} selected
                      </span>
                    </div>
                    <div className="admin-create-modules-grid">
                      {modules.map((mod) => {
                        const checked = initialModules.includes(mod.key);
                        return (
                          <label key={mod.key} className="admin-create-module-chip">
                            <input
                              type="checkbox"
                              className="form-check-input admin-module-checkbox mt-0"
                              checked={checked}
                              disabled={submitting}
                              onChange={() => toggleInitialModule(mod.key)}
                            />
                            <span className="small">{mod.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="modal-footer border-top bg-light rounded-bottom-4 py-2 px-4">
              <button
                type="button"
                className="btn btn-sm btn-light border"
                disabled={submitting}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary px-3 d-inline-flex align-items-center gap-2"
                disabled={submitting}
              >
                {submitting && (
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                )}
                <span>{submitting ? 'Saving...' : isEdit ? 'Save Changes' : 'Create User'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

interface AdminResetPasswordModalProps {
  target: AdminUserRecord;
  token: string | null;
  onClose: () => void;
}

function AdminResetPasswordModal({ target, token, onClose }: AdminResetPasswordModalProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (newPassword.trim().length === 0 || newPassword.length < 6 || newPassword.length > 50) {
      setError('New password must be 6–50 non-blank characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (!token) {
      setError('Session expired. Please sign in again.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`/api/admin/users/${target.locationId}/reset-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || 'Could not reset password.');
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setSucceeded(true);
    } catch {
      setError('Network error while resetting password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal fade show d-block change-pwd-backdrop"
      tabIndex={-1}
      onClick={() => !submitting && onClose()}
    >
      <div
        className="modal-dialog modal-dialog-centered change-pwd-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="modal-content border-0 rounded-4 shadow-lg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-reset-pwd-title"
        >
          <div className="modal-header border-bottom py-3 px-4">
            <div className="d-flex align-items-center gap-2">
              <span className="change-pwd-title-icon" aria-hidden="true">
                <KeyRound size={17} />
              </span>
              <div>
                <h5 id="admin-reset-pwd-title" className="modal-title h6 fw-bold mb-0">
                  Reset User Password
                </h5>
                <div className="change-pwd-account-sub">
                  {target.locationName} (<strong>@{target.username}</strong>)
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn-close"
              aria-label="Close"
              disabled={submitting}
              onClick={onClose}
            />
          </div>

          {succeeded ? (
            <>
              <div className="modal-body px-4 py-4">
                <div className="change-pwd-success-box" role="status">
                  <CheckCircle2 size={20} className="flex-shrink-0" aria-hidden="true" />
                  <div>
                    <div className="fw-semibold">Password reset complete</div>
                    <div className="small mt-1">
                      <strong>{target.username}</strong> can now sign in with the new password.
                    </div>
                  </div>
                </div>
              </div>
              <div className="modal-footer border-top bg-light rounded-bottom-4 py-2 px-4">
                <button type="button" className="btn btn-sm btn-primary px-3" onClick={onClose}>
                  Done
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <div className="modal-body px-4 py-3">
                {error && (
                  <div className="change-pwd-error-alert mb-3" role="alert">
                    <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="mb-3">
                  <label htmlFor="admin-reset-new" className="form-label small fw-semibold mb-1">
                    New Password
                  </label>
                  <div className="change-pwd-input-wrap">
                    <input
                      ref={inputRef}
                      id="admin-reset-new"
                      type={showNew ? 'text' : 'password'}
                      className="form-control form-control-sm change-pwd-input"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="6–50 characters"
                      maxLength={50}
                      autoComplete="new-password"
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="change-pwd-toggle"
                      onClick={() => setShowNew((prev) => !prev)}
                      aria-label={showNew ? 'Hide password' : 'Show password'}
                      aria-pressed={showNew}
                      disabled={submitting}
                    >
                      {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="mb-1">
                  <label htmlFor="admin-reset-confirm" className="form-label small fw-semibold mb-1">
                    Confirm New Password
                  </label>
                  <div className="change-pwd-input-wrap">
                    <input
                      id="admin-reset-confirm"
                      type={showConfirm ? 'text' : 'password'}
                      className="form-control form-control-sm change-pwd-input"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      maxLength={50}
                      autoComplete="new-password"
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="change-pwd-toggle"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                      aria-pressed={showConfirm}
                      disabled={submitting}
                    >
                      {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="modal-footer border-top bg-light rounded-bottom-4 py-2 px-4">
                <button
                  type="button"
                  className="btn btn-sm btn-light border"
                  disabled={submitting}
                  onClick={onClose}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-primary px-3 d-inline-flex align-items-center gap-2"
                  disabled={submitting}
                >
                  {submitting && (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                  )}
                  <span>{submitting ? 'Resetting...' : 'Reset Password'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
