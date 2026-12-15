import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CalendarDays,
  DollarSign,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { StoreSearchOption } from '../../components/common/StoreSearchSelect';
import { useAuth } from '../auth/AuthContext';
import {
  fetchManpowerOverview,
  fetchManpowerStores,
  type OverviewResponse,
} from './manpowerBudgetApi';
import { DailyManHoursTab } from './DailyManHoursTab';
import { OverviewRollupTab } from './OverviewRollupTab';
import { RateCardTab } from './RateCardTab';
import { StorePlantillaTab } from './StorePlantillaTab';
import './manpowerBudget.css';

type ManpowerSubTab = 'overview' | 'plantilla' | 'daily' | 'rates';

const SESSION_KEY = 'oracle-session-manpower-budget';

interface SavedSession {
  activeTab: ManpowerSubTab;
  year: number;
  month: number;
  selectedStore: string;
}

function loadSession(): Partial<SavedSession> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<SavedSession>;
  } catch {
    return {};
  }
}

export function ManpowerBudgetPage() {
  const { user, token } = useAuth();
  const saved = loadSession();
  const now = new Date();

  const [activeTab, setActiveTab] = useState<ManpowerSubTab>(saved.activeTab ?? 'overview');
  const [year, setYear] = useState<number>(saved.year ?? now.getFullYear());
  const [month, setMonth] = useState<number>(saved.month ?? now.getMonth() + 1);
  const [selectedStore, setSelectedStore] = useState<string>(saved.selectedStore ?? '');

  const [stores, setStores] = useState<StoreSearchOption[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const isAdmin = user?.access === 'admin';
  const canEdit = isAdmin || user?.access === 'Area Manager';

  useEffect(() => {
    try {
      const payload: SavedSession = { activeTab, year, month, selectedStore };
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [activeTab, year, month, selectedStore]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchManpowerStores(token)
      .then((res) => {
        if (cancelled) return;
        setStores(res.stores);
        setSelectedStore((prev) => {
          if (prev && res.stores.some((s) => s.LOCATIONNAME === prev)) return prev;
          return res.stores[0]?.LOCATIONNAME ?? '';
        });
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Failed to load stores for Manpower Budget:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await fetchManpowerOverview(token, year, month);
      setOverview(data);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Failed to load Manpower Budget overview.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, [token, year, month]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  function handleOpenStore(locationName: string, target: 'plantilla' | 'daily') {
    setSelectedStore(locationName);
    setActiveTab(target);
  }

  if (!token) return null;

  return (
    <div className="mp-workspace">
      {/* Page Header & Sub-tab Switcher */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div>
          <h4 className="fw-bold mb-1">Manpower Budget</h4>
          <p className="text-secondary small mb-0">
            Centralized wage rate cards, store plantilla headcount, and daily man-hours CS% monitoring synced with Desktop encoding.
          </p>
        </div>

        <div className="d-flex align-items-center gap-2">
          <span className="mp-pill mp-pill-neutral">
            <ShieldCheck size={13} />
            {isAdmin
              ? 'Admin · Full Edit'
              : canEdit
                ? 'Area Manager · Full Edit'
                : `${user?.access ?? 'Viewer'} · Read-only`}
          </span>
        </div>
      </div>

      <div className="mp-tab-bar" role="tablist" aria-label="Manpower Budget views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={`mp-tab-btn ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          <Building2 size={15} />
          Overview Rollup
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'plantilla'}
          className={`mp-tab-btn ${activeTab === 'plantilla' ? 'active' : ''}`}
          onClick={() => setActiveTab('plantilla')}
        >
          <Users size={15} />
          Store Plantilla
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'daily'}
          className={`mp-tab-btn ${activeTab === 'daily' ? 'active' : ''}`}
          onClick={() => setActiveTab('daily')}
        >
          <CalendarDays size={15} />
          Daily Man-Hours
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rates'}
          className={`mp-tab-btn ${activeTab === 'rates' ? 'active' : ''}`}
          onClick={() => setActiveTab('rates')}
        >
          <DollarSign size={15} />
          Rate Card
        </button>
      </div>

      {activeTab === 'overview' && (
        <OverviewRollupTab
          year={year}
          month={month}
          onChangeYear={setYear}
          onChangeMonth={setMonth}
          data={overview}
          loading={overviewLoading}
          error={overviewError}
          onReload={() => void loadOverview()}
          onOpenStore={handleOpenStore}
        />
      )}

      {activeTab === 'plantilla' && (
        <StorePlantillaTab
          token={token}
          stores={stores}
          selectedStore={selectedStore}
          onSelectStore={setSelectedStore}
          year={year}
          onChangeYear={setYear}
          canEdit={canEdit}
          onSaved={() => void loadOverview()}
        />
      )}

      {activeTab === 'daily' && (
        <DailyManHoursTab
          token={token}
          stores={stores}
          selectedStore={selectedStore}
          onSelectStore={setSelectedStore}
          year={year}
          month={month}
          onChangeYear={setYear}
          onChangeMonth={setMonth}
          canEdit={canEdit}
          onSaved={() => void loadOverview()}
        />
      )}

      {activeTab === 'rates' && (
        <RateCardTab
          token={token}
          canEdit={canEdit}
          onUpdated={() => void loadOverview()}
        />
      )}
    </div>
  );
}
