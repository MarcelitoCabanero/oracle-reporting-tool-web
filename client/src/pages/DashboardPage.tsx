import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Banknote,
  Calculator,
  ClipboardCheck,
  Clock,
  Database,
  FileText,
  Globe,
  Megaphone,
  Monitor,
  Pin,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Store,
  Tag,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { Page } from '../components/navigation/Sidebar';
import { hasModuleAccess, useAuth } from '../features/auth/AuthContext';
import {
  ANNOUNCEMENTS_CHANGED_EVENT,
  formatAnnouncementDateTime,
  getAnnouncementCategoryClass,
  type AnnouncementRecord,
} from '../features/announcements/AnnouncementsPage';

interface DashboardPageProps {
  onNavigate: (page: Page) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, token } = useAuth();
  const [activeAnnouncements, setActiveAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState(false);
  const [expandedAnnouncementId, setExpandedAnnouncementId] = useState<number | null>(null);

  const loadActiveAnnouncements = useCallback(async () => {
    if (!token) return;
    setLoadingAnnouncements(true);
    try {
      const res = await fetch('/api/announcements/active?limit=5', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setActiveAnnouncements(Array.isArray(data.announcements) ? data.announcements : []);
    } catch {
      // Non-blocking preview on dashboard
    } finally {
      setLoadingAnnouncements(false);
    }
  }, [token]);

  useEffect(() => {
    void loadActiveAnnouncements();
    const onChanged = () => void loadActiveAnnouncements();
    window.addEventListener(ANNOUNCEMENTS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(ANNOUNCEMENTS_CHANGED_EVENT, onChanged);
  }, [loadActiveAnnouncements]);

  const canManageAnnouncements = hasModuleAccess(user, 'announcements');

  return (
    <div className="container-fluid p-0">
      {/* Welcome Banner */}
      <section className="bg-white border rounded-4 p-4 mb-4 shadow-sm">
        <div className="d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
          <div>
            <div className="text-uppercase fw-bold small brand-text mb-2" style={{ color: 'var(--brand-orange)' }}>
              Overview
            </div>
            <h1 className="h4 fw-bold mb-2">Welcome back, {user?.username}</h1>
            <p className="text-secondary mb-0">
              Contemporain Foods Inc. internal reporting and analytics environment.
            </p>
          </div>

          <div className="d-flex align-items-center gap-3 bg-light border rounded-3 px-3 py-2">
            <div className="dashboard-icon-box text-primary">
              <Store size={20} />
            </div>
            <div className="lh-sm">
              <small className="text-secondary d-block mb-1">Assigned Role</small>
              <strong className="text-dark">{user?.access || 'Executive'}</strong>
            </div>
          </div>
        </div>
      </section>

      {/* Active Store Announcements Preview */}
      <section className="card border rounded-4 mb-4 shadow-sm bg-white">
        <div className="card-header bg-white border-bottom d-flex flex-wrap align-items-center justify-content-between gap-2 py-3">
          <div className="d-flex align-items-center gap-2">
            <div
              className="dashboard-icon-box d-flex align-items-center justify-content-center rounded-3"
              style={{ width: 34, height: 34, background: 'var(--brand-orange-soft)' }}
            >
              <Megaphone size={17} style={{ color: 'var(--brand-orange)' }} />
            </div>
            <div>
              <h2 className="h6 fw-bold mb-0">Latest Store Announcements</h2>
              <p className="small text-secondary mb-0">Active &amp; pinned broadcasts for stores</p>
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-light border d-inline-flex align-items-center gap-1"
              onClick={() => void loadActiveAnnouncements()}
              disabled={loadingAnnouncements}
              title="Refresh announcements"
            >
              <RefreshCw size={13} className={loadingAnnouncements ? 'spin' : ''} />
            </button>
            {canManageAnnouncements && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                onClick={() => onNavigate('announcements')}
              >
                Manage Announcements
              </button>
            )}
          </div>
        </div>

        <div className="card-body p-0">
          {loadingAnnouncements && activeAnnouncements.length === 0 ? (
            <div className="p-4 text-center small text-secondary">Loading active announcements...</div>
          ) : activeAnnouncements.length === 0 ? (
            <div className="p-4 text-center small text-secondary">
              No active announcements right now.
            </div>
          ) : (
            <div className="list-group list-group-flush rounded-bottom-4">
              {activeAnnouncements.map((item) => {
                const isExpanded = expandedAnnouncementId === item.announcementId;
                return (
                  <button
                    key={item.announcementId}
                    type="button"
                    className={`list-group-item list-group-item-action text-start px-3 px-lg-4 py-3 ann-dash-item ${
                      item.isPinned ? 'is-pinned' : ''
                    }`}
                    onClick={() =>
                      setExpandedAnnouncementId((prev) =>
                        prev === item.announcementId ? null : item.announcementId
                      )
                    }
                  >
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
                      <div className="d-flex align-items-center flex-wrap gap-2">
                        {item.isPinned && (
                          <span className="ann-pin-badge">
                            <Pin size={11} />
                            <span>Pinned</span>
                          </span>
                        )}
                        <span className={getAnnouncementCategoryClass(item.category)}>
                          {item.category}
                        </span>
                        {item.versionTag && (
                          <span className="ann-version-badge">
                            <Tag size={10} />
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
                              <Globe size={11} />
                              <span>All Stores</span>
                            </>
                          ) : (
                            <>
                              <Store size={11} />
                              <span>{item.locationName}</span>
                            </>
                          )}
                        </span>
                      </div>

                      <small className="text-secondary d-inline-flex align-items-center gap-1">
                        <Clock size={11} />
                        <span>{formatAnnouncementDateTime(item.createdAt)}</span>
                      </small>
                    </div>

                    <div className="fw-semibold small mb-1">{item.title}</div>
                    <div
                      className={`small text-secondary ${
                        isExpanded ? 'ann-message-body' : 'ann-dash-clamp'
                      }`}
                    >
                      {item.message}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* KPI Cards */}
      <section className="row g-3 mb-4">
        <div className="col-12 col-sm-6 col-xl-3">
          <KpiCard
            title="Theoretical BOMs"
            value="Active"
            description="Multi-level recipe calculation"
            icon={<Calculator size={20} style={{ color: 'var(--brand-orange)' }} />}
          />
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <KpiCard
            title="Transactions"
            value="~200M"
            description="dts_details historical lines"
            icon={<ReceiptText size={20} style={{ color: 'var(--brand-orange)' }} />}
          />
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <KpiCard
            title="Database"
            value="OracleDB"
            description="MSSQL Server 2016"
            icon={<Database size={20} style={{ color: 'var(--brand-orange)' }} />}
          />
        </div>

        <div className="col-12 col-sm-6 col-xl-3">
          <KpiCard
            title="Deployment"
            value="LAN Target"
            description="Synology Container Manager"
            icon={<Monitor size={20} style={{ color: 'var(--brand-orange)' }} />}
          />
        </div>
      </section>

      {/* Bottom Cards: System Status & Quick Actions */}
      <section className="row g-3">
        <div className="col-12 col-xl-6">
          <div className="card border rounded-4 h-100 shadow-sm">
            <div className="card-header bg-white border-bottom d-flex align-items-center justify-content-between py-3">
              <div>
                <h2 className="h6 fw-bold mb-1">System Status</h2>
                <p className="small text-secondary mb-0">Current application environment</p>
              </div>
              <div className="dashboard-icon-box text-primary">
                <Activity size={19} />
              </div>
            </div>

            <div className="card-body p-0">
              <SystemInfo
                icon={<Database size={18} className="text-secondary" />}
                label="Database Host"
                value="192.168.5.201:1433 (OracleDB)"
                status="online"
              />
              <SystemInfo
                icon={<ShieldCheck size={18} className="text-secondary" />}
                label="Authenticated User"
                value={`${user?.username} (${user?.access})`}
              />
              <SystemInfo
                icon={<FileText size={18} className="text-secondary" />}
                label="Active Reporting Stored Procedure"
                value="dbo.usp_CalculateBOMRequirements"
                status="online"
              />
            </div>
          </div>
        </div>

        <div className="col-12 col-xl-6">
          <div className="card border rounded-4 h-100 shadow-sm">
            <div className="card-header bg-white border-bottom d-flex align-items-center justify-content-between py-3">
              <div>
                <h2 className="h6 fw-bold mb-1">Quick Actions</h2>
                <p className="small text-secondary mb-0">Frequently accessed modules</p>
              </div>
              <div className="dashboard-icon-box text-primary">
                <TrendingUp size={19} />
              </div>
            </div>

            <div className="card-body p-3">
              <div className="row g-2">
                {hasModuleAccess(user, 'bom') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Calculator size={19} style={{ color: 'var(--brand-orange)' }} />}
                      title="Theoretical BOM"
                      description="Calculate raw-material needs"
                      onClick={() => onNavigate('bom')}
                      highlight
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'system-sales') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<TrendingUp size={19} className="text-secondary" />}
                      title="System Sales"
                      description="Sales summary & tender breakdown"
                      onClick={() => onNavigate('system-sales')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'deposit') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Banknote size={19} className="text-secondary" />}
                      title="Deposit Monitoring"
                      description="Review store deposits"
                      onClick={() => onNavigate('deposit')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'manpower-budget') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Users size={19} className="text-secondary" />}
                      title="Manpower Budget"
                      description="Rate cards, store plantilla & daily man-hours CS%"
                      onClick={() => onNavigate('manpower-budget')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'menu-item') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<ReceiptText size={19} className="text-secondary" />}
                      title="Menu Item Sales"
                      description="Sales Type Matrix & Summary"
                      onClick={() => onNavigate('menu-item')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'promotions') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Tag size={19} className="text-secondary" />}
                      title="Promotion Monitoring"
                      description="Track promos, receipt items & performance"
                      onClick={() => onNavigate('promotions')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'sales-target') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Target size={19} className="text-secondary" />}
                      title="Quarterly Sales Target"
                      description="Suggest targets, category qty & YoY analytics"
                      onClick={() => onNavigate('sales-target')}
                    />
                  </div>
                )}

                {hasModuleAccess(user, 'viber-sales') && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<ClipboardCheck size={19} style={{ color: 'var(--brand-orange)' }} />}
                      title="Viber Sales (EOD)"
                      description="Review, verify & lock store EOD submissions"
                      onClick={() => onNavigate('viber-sales')}
                    />
                  </div>
                )}

                {canManageAnnouncements && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<Megaphone size={19} style={{ color: 'var(--brand-orange)' }} />}
                      title="Store Announcements"
                      description="Post updates, promos & advisories to stores"
                      onClick={() => onNavigate('announcements')}
                    />
                  </div>
                )}

                {user?.access === 'admin' && (
                  <div className="col-12 col-md-6">
                    <QuickAction
                      icon={<ShieldCheck size={19} style={{ color: 'var(--brand-orange)' }} />}
                      title="User Maintenance"
                      description="Manage accounts & flexible module access"
                      onClick={() => onNavigate('user-management')}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

interface KpiCardProps {
  title: string;
  value: string;
  description: string;
  icon: ReactNode;
}

function KpiCard({ title, value, description, icon }: KpiCardProps) {
  return (
    <article className="card border rounded-4 h-100 shadow-sm bg-white">
      <div className="card-body d-flex align-items-center gap-3">
        <div
          className="dashboard-icon-box flex-shrink-0 d-flex align-items-center justify-content-center rounded-3"
          style={{ width: 44, height: 44, background: 'var(--brand-orange-soft)' }}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <small className="text-secondary d-block mb-1">{title}</small>
          <div className="fs-4 fw-bold lh-sm mb-1">{value}</div>
          <small className="text-secondary" style={{ fontSize: '0.75rem' }}>{description}</small>
        </div>
      </div>
    </article>
  );
}

interface SystemInfoProps {
  icon: ReactNode;
  label: string;
  value: string;
  status?: 'online';
}

function SystemInfo({ icon, label, value, status }: SystemInfoProps) {
  return (
    <div className="d-flex align-items-center gap-3 px-3 py-3 border-bottom">
      <div className="dashboard-icon-box flex-shrink-0">{icon}</div>
      <div className="flex-grow-1 min-w-0">
        <small className="text-secondary d-block mb-1">{label}</small>
        <strong className="d-block text-truncate small">{value}</strong>
      </div>
      {status && (
        <span className="badge text-bg-success bg-opacity-10 text-success border border-success border-opacity-25">
          Online
        </span>
      )}
    </div>
  );
}

interface QuickActionProps {
  icon: ReactNode;
  title: string;
  description: string;
  onClick: () => void;
  highlight?: boolean;
}

function QuickAction({ icon, title, description, onClick, highlight }: QuickActionProps) {
  return (
    <button
      type="button"
      className={`btn ${
        highlight ? 'btn-outline-primary border-primary' : 'btn-light border'
      } rounded-3 w-100 h-100 d-flex align-items-center gap-3 text-start p-3`}
      onClick={onClick}
    >
      <span className="dashboard-icon-box flex-shrink-0">{icon}</span>
      <span className="min-w-0">
        <strong className="d-block mb-1 small">{title}</strong>
        <small className="text-secondary d-block" style={{ fontSize: '0.75rem' }}>{description}</small>
      </span>
    </button>
  );
}
