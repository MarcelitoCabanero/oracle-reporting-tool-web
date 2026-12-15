import { useEffect, useState } from 'react';
import { AppLayout } from '../layouts/AppLayout';
import { LoginForm } from '../features/auth/LoginForm';
import { DashboardPage } from '../pages/DashboardPage';
import { BomReport } from '../features/bom/BomReport';
import { RofReport } from '../features/rof/RofReport';
import { DepositMonitoring } from '../features/deposit/DepositMonitoring';
import { ManpowerBudgetPage } from '../features/manpowerbudget/ManpowerBudgetPage';
import { DepositNotificationProvider } from '../features/deposit/DepositNotificationContext';
import { MenuItemReport } from '../features/menuitem/MenuItemReport';
import { SystemSalesSummary } from '../features/systemsales/SystemSalesSummary';
import { FinanceInsightDashboard } from '../features/financeinsight/FinanceInsightDashboard';
import { PromotionsReport } from '../features/promotions/PromotionsReport';
import { SalesTargetReport } from '../features/salestarget/SalesTargetReport';
import { ViberSalesPage } from '../features/vibersales/ViberSalesPage';
import { AnnouncementsPage } from '../features/announcements/AnnouncementsPage';
import { UserManagementPage } from '../features/admin/UserManagementPage';
import { PromoSkuTagsPage } from '../features/admin/PromoSkuTagsPage';
import { SessionTimeoutModal } from '../components/common/SessionTimeoutModal';
import { ALL_MODULE_KEYS, hasModuleAccess, useAuth } from '../features/auth/AuthContext';
import type { Page, Theme } from '../components/navigation/Sidebar';
import logo from '../assets/jco-logo.png';

const themeStorageKey = 'oracle-reporting-tool-theme';
const activePageStorageKey = 'oracle-reporting-active-page';

const validPages: Page[] = [
  'dashboard',
  'bom',
  'finance-insight',
  'hourly-sales',
  'system-sales',
  'menu-item',
  'promotions',
  'sales-target',
  'viber-sales',
  'tender-listing',
  'rof',
  'deposit',
  'manpower-budget',
  'announcements',
  'user-management',
  'promo-sku-tags',
];

function getInitialTheme(): Theme {
  const savedTheme = window.localStorage.getItem(themeStorageKey);
  return savedTheme === 'dark' ? 'dark' : 'light';
}

function getInitialPage(): Page {
  const saved = window.sessionStorage.getItem(activePageStorageKey) as Page | null;
  if (saved && validPages.includes(saved)) {
    return saved;
  }
  return 'bom';
}

function PlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="system-sales-placeholder">
      <h5 className="fw-bold text-dark">{title}</h5>
      <p className="text-secondary">{description}</p>
    </div>
  );
}

export function App() {
  const [activePage, setActivePage] = useState<Page>(getInitialPage);
  const [visitedPages, setVisitedPages] = useState<Record<string, boolean>>(() => ({
    [getInitialPage()]: true,
  }));
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const { user, isLoading } = useAuth();

  function handleNavigate(nextPage: Page) {
    if (!hasModuleAccess(user, nextPage)) return;
    setActivePage(nextPage);
    setVisitedPages((prev) => (prev[nextPage] ? prev : { ...prev, [nextPage]: true }));
    window.sessionStorage.setItem(activePageStorageKey, nextPage);
  }

  // Ensure activePage is always permitted for the signed-in user
  useEffect(() => {
    if (!user) return;
    if (hasModuleAccess(user, activePage)) return;

    const preferredOrder: Page[] = ['bom', ...ALL_MODULE_KEYS, 'user-management'];
    const fallback = preferredOrder.find((p) => hasModuleAccess(user, p));
    if (fallback) {
      setActivePage(fallback);
      setVisitedPages((prev) => (prev[fallback] ? prev : { ...prev, [fallback]: true }));
      window.sessionStorage.setItem(activePageStorageKey, fallback);
    }
  }, [user, activePage]);

  function changeTheme(nextTheme: Theme) {
    setTheme(nextTheme);
    window.localStorage.setItem(themeStorageKey, nextTheme);
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (isLoading) {
    return (
      <div
        className="min-vh-100 d-flex flex-column align-items-center justify-content-center gap-3"
        style={{ background: 'var(--app-bg)' }}
      >
        <img
          src={logo}
          alt="Oracle Reporting Tool"
          style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'contain' }}
        />
        <div className="d-flex align-items-center gap-2 text-secondary small">
          <span className="spinner-border spinner-border-sm text-primary" role="status" aria-hidden="true" />
          <span>Loading Oracle Reporting Tool...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginForm />;
  }

  function renderPlaceholderPage() {
    switch (activePage) {
      case 'hourly-sales':
        return (
          <PlaceholderPage
            title="Hourly Sales"
            description="Hourly store sales breakdown and peak performance analytics."
          />
        );

      case 'tender-listing':
        return (
          <PlaceholderPage
            title="Tender Listing"
            description="Payment tender methods, credit/debit collections, and cash reconciliation."
          />
        );

      default:
        return null;
    }
  }

  const canAccess = (page: Page) => hasModuleAccess(user, page);
  const hasAnyAllowedModule =
    user.access === 'admin' || ALL_MODULE_KEYS.some((key) => hasModuleAccess(user, key));

  return (
    <DepositNotificationProvider onNavigateToDeposit={() => handleNavigate('deposit')}>
      <AppLayout
        activePage={activePage}
        onNavigate={handleNavigate}
        theme={theme}
        onThemeChange={changeTheme}
      >
        {!hasAnyAllowedModule ? (
          <div className="card border rounded-4 p-5 text-center shadow-sm mx-auto" style={{ maxWidth: 520 }}>
            <h5 className="fw-bold mb-2">No Modules Assigned</h5>
            <p className="text-secondary small mb-0">
              Your account does not currently have any reporting modules enabled. Please contact an Administrator to request module access.
            </p>
          </div>
        ) : (
          <>
            {/* Keep active report modules mounted once visited so switching pages preserves state & scroll position */}
            {canAccess('dashboard') && (visitedPages.dashboard || activePage === 'dashboard') && (
              <div style={{ display: activePage === 'dashboard' ? 'block' : 'none' }}>
                <DashboardPage onNavigate={handleNavigate} />
              </div>
            )}

            {canAccess('bom') && (visitedPages.bom || activePage === 'bom') && (
              <div style={{ display: activePage === 'bom' ? 'block' : 'none' }}>
                <BomReport />
              </div>
            )}

            {canAccess('rof') && (visitedPages.rof || activePage === 'rof') && (
              <div style={{ display: activePage === 'rof' ? 'block' : 'none' }}>
                <RofReport />
              </div>
            )}

            {canAccess('deposit') && (visitedPages.deposit || activePage === 'deposit') && (
              <div style={{ display: activePage === 'deposit' ? 'block' : 'none' }}>
                <DepositMonitoring />
              </div>
            )}

            {canAccess('manpower-budget') && (visitedPages['manpower-budget'] || activePage === 'manpower-budget') && (
              <div style={{ display: activePage === 'manpower-budget' ? 'block' : 'none' }}>
                <ManpowerBudgetPage />
              </div>
            )}

            {canAccess('menu-item') && (visitedPages['menu-item'] || activePage === 'menu-item') && (
              <div style={{ display: activePage === 'menu-item' ? 'block' : 'none' }}>
                <MenuItemReport />
              </div>
            )}

            {canAccess('system-sales') && (visitedPages['system-sales'] || activePage === 'system-sales') && (
              <div style={{ display: activePage === 'system-sales' ? 'block' : 'none' }}>
                <SystemSalesSummary />
              </div>
            )}

            {canAccess('promotions') && (visitedPages.promotions || activePage === 'promotions') && (
              <div style={{ display: activePage === 'promotions' ? 'block' : 'none' }}>
                <PromotionsReport />
              </div>
            )}

            {canAccess('sales-target') && (visitedPages['sales-target'] || activePage === 'sales-target') && (
              <div style={{ display: activePage === 'sales-target' ? 'block' : 'none' }}>
                <SalesTargetReport />
              </div>
            )}

            {canAccess('viber-sales') && (visitedPages['viber-sales'] || activePage === 'viber-sales') && (
              <div style={{ display: activePage === 'viber-sales' ? 'block' : 'none' }}>
                <ViberSalesPage />
              </div>
            )}

            {canAccess('finance-insight') && (visitedPages['finance-insight'] || activePage === 'finance-insight') && (
              <div style={{ display: activePage === 'finance-insight' ? 'block' : 'none' }}>
                <FinanceInsightDashboard />
              </div>
            )}

            {canAccess('announcements') && (visitedPages.announcements || activePage === 'announcements') && (
              <div style={{ display: activePage === 'announcements' ? 'block' : 'none' }}>
                <AnnouncementsPage />
              </div>
            )}

            {canAccess('user-management') && (visitedPages['user-management'] || activePage === 'user-management') && (
              <div style={{ display: activePage === 'user-management' ? 'block' : 'none' }}>
                <UserManagementPage />
              </div>
            )}

            {canAccess('promo-sku-tags') && (visitedPages['promo-sku-tags'] || activePage === 'promo-sku-tags') && (
              <div style={{ display: activePage === 'promo-sku-tags' ? 'block' : 'none' }}>
                <PromoSkuTagsPage />
              </div>
            )}

            {renderPlaceholderPage()}
          </>
        )}

        {/* Inactivity Session Timeout Warning Modal */}
        <SessionTimeoutModal />
      </AppLayout>
    </DepositNotificationProvider>
  );
}

export default App;
