import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Award,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Gift,
  Info,
  Layers3,
  PieChart,
  RefreshCw,
  Search,
  ShoppingBag,
  Store as StoreIcon,
  TrendingUp,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { StoreMultiSelect } from '../../components/common/StoreSearchSelect';
import {
  exportMenuItemFocToExcel,
  exportMenuItemFocToPdf,
  exportMenuItemPivotToExcel,
  exportMenuItemPivotToPdf,
  exportMenuItemSummaryToExcel,
  exportMenuItemSummaryToPdf,
  type MenuItemDailyTrendRow,
  type MenuItemDataSource,
  type MenuItemFilterMeta,
  type MenuItemFocRow,
  type MenuItemHourlyBucket,
  type MenuItemHourlyResponse,
  type MenuItemMetrics,
  type MenuItemSalesTypeRow,
  type MenuItemStoreTrendRow,
  type MenuItemSummaryRow,
  type PivotedMenuItemRow,
} from './menuItemExportUtils';

const FOC_MARKETING_ORDER_TYPES = [
  'FOC Mktg Photoshoot',
  'FOC Mktg Sampling',
  'FOC Mktg Package',
  'FOC Mktg Promotion',
];

type HourlyRangeMode = 'active' | 'full24';

interface StoreOption {
  LOCATIONID: number;
  LOCATIONNAME: string;
  ORGLOCATIONREF: string;
}

type MenuItemTab = 'sales-type' | 'summary' | 'foc';
type TrendGranularity = 'store' | 'daily' | 'monthly';
type ChartMetricMode = 'netSales' | 'qty';
type TrendSortOrder = 'chronological' | 'desc' | 'asc';

const MENU_ITEM_SESSION_KEY = 'oracle-session-menuitem';

interface MenuItemSavedSession {
  activeTab: MenuItemTab;
  selectedLocation?: string; // Legacy single-select (migrated on load)
  selectedLocations?: string[]; // [] = ALL STORES, non-empty = specific stores
  dateFrom: string;
  dateTo: string;
  // Tab 1: Sales Type Pivot
  salesTypeRows: MenuItemSalesTypeRow[];
  salesTypes: string[];
  salesTypeLoadedFilters: MenuItemFilterMeta | null;
  selectedSalesType?: string; // Legacy single-select (migrated on load)
  selectedSalesTypes?: string[]; // [] = All Sales Types
  salesTypeSearch: string;
  hideZeroItems: boolean;
  // Tab 2: Summary + Graphical Report
  summaryRows: MenuItemSummaryRow[];
  dailyTrend: MenuItemDailyTrendRow[];
  storeTrend?: MenuItemStoreTrendRow[];
  majorGroups: string[];
  familyGroups: string[];
  summaryLoadedFilters: MenuItemFilterMeta | null;
  selectedMajorGroup: string;
  selectedFamilyGroup: string;
  summarySearch: string;
  trendGranularity: TrendGranularity;
  trendMetric: ChartMetricMode;
  trendSortOrder?: TrendSortOrder;
  topItemsMetric: ChartMetricMode;
  // Tab 3: Menu Item by FOC
  focRows?: MenuItemFocRow[];
  focLoadedFilters?: MenuItemFilterMeta | null;
  selectedFocOrderTypes?: string[];
  selectedFocStoreFilter?: string;
  focSearch?: string;
}

function loadMenuItemSession(): Partial<MenuItemSavedSession> {
  try {
    const raw = window.sessionStorage.getItem(MENU_ITEM_SESSION_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<MenuItemSavedSession>;
  } catch {
    return {};
  }
}

function todayString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function yesterdayString(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatMoney(value: number): string {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatQty(value: number): string {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatShortDate(dateStr: string): string {
  if (!dateStr) return '';
  if (dateStr.length === 7) {
    const [y, m] = dateStr.split('-');
    const d = new Date(Number(y), Number(m) - 1, 1);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-PH', { month: 'short', year: 'numeric' });
  }
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
}

function formatFullDate(dateStr: string): string {
  if (!dateStr) return '';
  if (dateStr.length === 7) {
    const [y, m] = dateStr.split('-');
    const d = new Date(Number(y), Number(m) - 1, 1);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
  }
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatHourShort(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${hour < 12 ? 'a' : 'p'}`;
}

function formatHourRange(hour: number): string {
  const fmt = (h: number) => {
    const norm = ((h % 24) + 24) % 24;
    const h12 = norm % 12 === 0 ? 12 : norm % 12;
    return `${h12}:00 ${norm < 12 ? 'AM' : 'PM'}`;
  };
  return `${fmt(hour)} – ${fmt(hour + 1)}`;
}

function formatDataSourceLabel(source?: MenuItemDataSource): string | null {
  if (source === 'aggregate') return 'Pre-Aggregated';
  if (source === 'hybrid') return 'Hybrid (Agg + Live)';
  if (source === 'raw') return 'Live Raw';
  return null;
}

/** "PH002-MOA" -> "MOA" */
function getShortStoreLabel(locationName: string): string {
  const idx = locationName.lastIndexOf('-');
  return idx >= 0 ? locationName.slice(idx + 1).trim() : locationName.trim();
}

function isZeroValue(value: number): boolean {
  return Math.abs(Number(value || 0)) < 0.005;
}

function computeNiceAxisScale(maxVal: number): { axisMax: number; ticks: number[] } {
  if (!Number.isFinite(maxVal) || maxVal <= 0) {
    return { axisMax: 100, ticks: [100, 75, 50, 25, 0] };
  }
  const roughStep = maxVal / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const niceMultipliers = [1, 1.25, 1.5, 2, 2.5, 5, 10];
  const chosenMultiplier = niceMultipliers.find((m) => m >= normalized) ?? 10;
  const step = chosenMultiplier * magnitude;
  const axisMax = step * 4;
  return {
    axisMax,
    ticks: [step * 4, step * 3, step * 2, step, 0],
  };
}

function formatAxisTick(value: number, metric: ChartMetricMode): string {
  if (value === 0) return metric === 'netSales' ? '₱0' : '0';
  const abs = Math.abs(value);
  const prefix = metric === 'netSales' ? '₱' : '';
  if (abs >= 1_000_000) {
    const m = value / 1_000_000;
    return `${prefix}${Number.isInteger(m) ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const k = value / 1_000;
    return `${prefix}${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(1)}K`;
  }
  return `${prefix}${Math.round(value).toLocaleString('en-PH')}`;
}

const emptyMetrics: MenuItemMetrics = {
  qty: 0,
  grossAmount: 0,
  itemDiscount: 0,
  netSales: 0,
};

export function MenuItemReport() {
  const { user, token } = useAuth();
  const savedSession = useMemo(() => loadMenuItemSession(), []);

  // View Tab
  const [activeTab, setActiveTab] = useState<MenuItemTab>(
    () => savedSession.activeTab ?? 'sales-type'
  );

  // Store list & shared filters ([] = ALL STORES)
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [selectedLocations, setSelectedLocations] = useState<string[]>(() => {
    if (Array.isArray(savedSession.selectedLocations)) {
      return savedSession.selectedLocations.filter((loc) => loc && loc !== 'ALL');
    }
    if (savedSession.selectedLocation && savedSession.selectedLocation !== 'ALL') {
      return [savedSession.selectedLocation];
    }
    return [];
  });
  const [dateFrom, setDateFrom] = useState<string>(
    () => savedSession.dateFrom ?? yesterdayString()
  );
  const [dateTo, setDateTo] = useState<string>(() => savedSession.dateTo ?? yesterdayString());

  // Tab 1: Menu Item by Sales Type state
  const [salesTypeRows, setSalesTypeRows] = useState<MenuItemSalesTypeRow[]>(
    () => savedSession.salesTypeRows ?? []
  );
  const [salesTypes, setSalesTypes] = useState<string[]>(() => savedSession.salesTypes ?? []);
  const [salesTypeLoadedFilters, setSalesTypeLoadedFilters] = useState<MenuItemFilterMeta | null>(
    () => savedSession.salesTypeLoadedFilters ?? null
  );
  const [salesTypeLoading, setSalesTypeLoading] = useState<boolean>(false);
  const [salesTypeError, setSalesTypeError] = useState<string | null>(null);
  const [selectedSalesTypes, setSelectedSalesTypes] = useState<string[]>(() => {
    if (Array.isArray(savedSession.selectedSalesTypes)) {
      return savedSession.selectedSalesTypes.filter(Boolean);
    }
    if (savedSession.selectedSalesType) {
      return [savedSession.selectedSalesType];
    }
    return [];
  });
  const [salesTypeSearch, setSalesTypeSearch] = useState<string>(
    () => savedSession.salesTypeSearch ?? ''
  );
  const [hideZeroItems, setHideZeroItems] = useState<boolean>(
    () => savedSession.hideZeroItems ?? false
  );

  // Tab 2: Menu Item Summary + Graphical Report state
  const [summaryRows, setSummaryRows] = useState<MenuItemSummaryRow[]>(
    () => savedSession.summaryRows ?? []
  );
  const [dailyTrend, setDailyTrend] = useState<MenuItemDailyTrendRow[]>(
    () => savedSession.dailyTrend ?? []
  );
  const [storeTrend, setStoreTrend] = useState<MenuItemStoreTrendRow[]>(
    () => savedSession.storeTrend ?? []
  );
  const [majorGroups, setMajorGroups] = useState<string[]>(() => savedSession.majorGroups ?? []);
  const [familyGroups, setFamilyGroups] = useState<string[]>(() => savedSession.familyGroups ?? []);
  const [summaryLoadedFilters, setSummaryLoadedFilters] = useState<MenuItemFilterMeta | null>(
    () => savedSession.summaryLoadedFilters ?? null
  );
  const [summaryLoading, setSummaryLoading] = useState<boolean>(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [selectedMajorGroup, setSelectedMajorGroup] = useState<string>(
    () => savedSession.selectedMajorGroup ?? ''
  );
  const [selectedFamilyGroup, setSelectedFamilyGroup] = useState<string>(
    () => savedSession.selectedFamilyGroup ?? ''
  );
  const [summarySearch, setSummarySearch] = useState<string>(
    () => savedSession.summarySearch ?? ''
  );

  // Graphical Chart Controls
  const [trendGranularity, setTrendGranularity] = useState<TrendGranularity>(
    () => savedSession.trendGranularity ?? 'daily'
  );
  const [trendMetric, setTrendMetric] = useState<ChartMetricMode>(
    () => savedSession.trendMetric ?? 'netSales'
  );
  const [trendSortOrder, setTrendSortOrder] = useState<TrendSortOrder>(
    () => savedSession.trendSortOrder ?? 'chronological'
  );
  const [topItemsMetric, setTopItemsMetric] = useState<ChartMetricMode>(
    () => savedSession.topItemsMetric ?? 'netSales'
  );
  const [hoveredTrendIndex, setHoveredTrendIndex] = useState<number | null>(null);
  const [showChartInfo, setShowChartInfo] = useState<boolean>(false);

  // Hourly Sold Trend & Performance state (non-blocking parallel loader)
  const [hourlyData, setHourlyData] = useState<MenuItemHourlyResponse | null>(null);
  const [hourlyLoading, setHourlyLoading] = useState<boolean>(false);
  const [hourlyError, setHourlyError] = useState<string | null>(null);
  const [hourlyMetric, setHourlyMetric] = useState<ChartMetricMode>('netSales');
  const [hourlyRangeMode, setHourlyRangeMode] = useState<HourlyRangeMode>('active');

  // Tab 3: Menu Item by FOC state
  const [focRows, setFocRows] = useState<MenuItemFocRow[]>(() => savedSession.focRows ?? []);
  const [focLoadedFilters, setFocLoadedFilters] = useState<MenuItemFilterMeta | null>(
    () => savedSession.focLoadedFilters ?? null
  );
  const [focLoading, setFocLoading] = useState<boolean>(false);
  const [focError, setFocError] = useState<string | null>(null);
  const [selectedFocOrderTypes, setSelectedFocOrderTypes] = useState<string[]>(
    () => savedSession.selectedFocOrderTypes ?? []
  );
  const [selectedFocStoreFilter, setSelectedFocStoreFilter] = useState<string>(
    () => savedSession.selectedFocStoreFilter ?? ''
  );
  const [focSearch, setFocSearch] = useState<string>(() => savedSession.focSearch ?? '');

  const salesTypeAbortRef = useRef<AbortController | null>(null);
  const summaryAbortRef = useRef<AbortController | null>(null);
  const hourlyAbortRef = useRef<AbortController | null>(null);
  const focAbortRef = useRef<AbortController | null>(null);
  const hydratedHourlyRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      salesTypeAbortRef.current?.abort();
      summaryAbortRef.current?.abort();
      hourlyAbortRef.current?.abort();
      focAbortRef.current?.abort();
    };
  }, []);

  // Persist session state to sessionStorage
  useEffect(() => {
    try {
      const payload: MenuItemSavedSession = {
        activeTab,
        selectedLocations,
        dateFrom,
        dateTo,
        salesTypeRows,
        salesTypes,
        salesTypeLoadedFilters,
        selectedSalesTypes,
        salesTypeSearch,
        hideZeroItems,
        summaryRows,
        dailyTrend,
        storeTrend,
        majorGroups,
        familyGroups,
        summaryLoadedFilters,
        selectedMajorGroup,
        selectedFamilyGroup,
        summarySearch,
        trendGranularity,
        trendMetric,
        trendSortOrder,
        topItemsMetric,
        focRows,
        focLoadedFilters,
        selectedFocOrderTypes,
        selectedFocStoreFilter,
        focSearch,
      };
      window.sessionStorage.setItem(MENU_ITEM_SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    activeTab,
    selectedLocations,
    dateFrom,
    dateTo,
    salesTypeRows,
    salesTypes,
    salesTypeLoadedFilters,
    selectedSalesTypes,
    salesTypeSearch,
    hideZeroItems,
    summaryRows,
    dailyTrend,
    storeTrend,
    majorGroups,
    familyGroups,
    summaryLoadedFilters,
    selectedMajorGroup,
    selectedFamilyGroup,
    summarySearch,
    trendGranularity,
    trendMetric,
    trendSortOrder,
    topItemsMetric,
    focRows,
    focLoadedFilters,
    selectedFocOrderTypes,
    selectedFocStoreFilter,
    focSearch,
  ]);

  // Fetch active physical stores on mount
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    fetch('/api/reports/menu-item/stores', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load stores');
        return res.json();
      })
      .then((data: { stores?: StoreOption[] }) => {
        if (cancelled) return;
        const list = data.stores ?? [];
        setStores(list);
        if (list.length > 0 && list[0]) {
          const validSet = new Set(list.map((s) => s.LOCATIONNAME));
          const hasSavedSelection =
            Array.isArray(savedSession.selectedLocations) ||
            Boolean(savedSession.selectedLocation);
          setSelectedLocations((current) => {
            const validCurrent = current.filter((loc) => validSet.has(loc));
            if (validCurrent.length > 0) return validCurrent;
            if (list.length === 1) return [list[0].LOCATIONNAME];
            if (!hasSavedSelection) {
              const userStore = list.find(
                (s) => s.LOCATIONNAME.toLowerCase() === (user?.locationName ?? '').toLowerCase()
              );
              if (userStore) return [userStore.LOCATIONNAME];
            }
            return [];
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Error fetching Menu Item stores:', err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, user?.locationName, savedSession.selectedLocation, savedSession.selectedLocations]);

  const formatLocationsLabel = (locs: string[]) => {
    if (locs.length === 0) return 'ALL';
    if (locs.length === 1) return locs[0]!;
    return `${locs.length} Stores Selected`;
  };

  // Non-blocking fetcher for Hourly Sold Trend & Performance
  async function fetchMenuItemHourly(params: {
    locationName: string;
    locationNames?: string[];
    dateFrom: string;
    dateTo: string;
  }) {
    if (!token) return;
    hourlyAbortRef.current?.abort();
    const controller = new AbortController();
    hourlyAbortRef.current = controller;

    setHourlyLoading(true);
    setHourlyError(null);

    try {
      const res = await fetch('/api/reports/menu-item/hourly', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
        body: JSON.stringify(params),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load Hourly Sold Trend.');
      }

      if (!controller.signal.aborted) {
        setHourlyData(data as MenuItemHourlyResponse);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setHourlyError((err as Error).message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setHourlyLoading(false);
      }
    }
  }

  // Hydrate Hourly card once if summaryLoadedFilters was restored from sessionStorage
  useEffect(() => {
    if (!token || !summaryLoadedFilters || hydratedHourlyRef.current) return;
    hydratedHourlyRef.current = true;
    void fetchMenuItemHourly({
      locationName: summaryLoadedFilters.locationName,
      locationNames: summaryLoadedFilters.locationNames,
      dateFrom: summaryLoadedFilters.dateFrom,
      dateTo: summaryLoadedFilters.dateTo,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, summaryLoadedFilters]);

  // Generate Tab 1: Menu Item by Sales Type
  async function handleGenerateSalesType() {
    if (stores.length === 0) {
      setSalesTypeError('Please wait for stores to load.');
      return;
    }
    if (!dateFrom || !dateTo) {
      setSalesTypeError('Please select both Date From and Date To.');
      return;
    }
    if (dateTo < dateFrom) {
      setSalesTypeError('Date To cannot be earlier than Date From.');
      return;
    }

    salesTypeAbortRef.current?.abort();
    const controller = new AbortController();
    salesTypeAbortRef.current = controller;

    setSalesTypeError(null);
    setSalesTypeLoading(true);

    const requestLocationNames = [...selectedLocations];
    const requestLocationLabel = formatLocationsLabel(requestLocationNames);

    try {
      const res = await fetch('/api/reports/menu-item/by-sales-type', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          locationName: requestLocationLabel,
          locationNames: requestLocationNames,
          dateFrom,
          dateTo,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate Menu Item by Sales Type report.');
      }

      if (controller.signal.aborted) return;

      setSalesTypeRows(data.rows ?? []);
      setSalesTypes(data.salesTypes ?? []);
      setSelectedSalesTypes([]);
      setSalesTypeSearch('');
      setSalesTypeLoadedFilters({
        locationName: data.filters?.locationName ?? requestLocationLabel,
        locationNames: requestLocationNames,
        dateFrom,
        dateTo,
        dataSource: data.dataSource as MenuItemDataSource | undefined,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setSalesTypeError((err as Error).message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setSalesTypeLoading(false);
      }
    }
  }

  // Generate Tab 2: Menu Item Summary + Graphical Report + Hourly Sold Trend
  async function handleGenerateSummary() {
    if (stores.length === 0) {
      setSummaryError('Please wait for stores to load.');
      return;
    }
    if (!dateFrom || !dateTo) {
      setSummaryError('Please select both Date From and Date To.');
      return;
    }
    if (dateTo < dateFrom) {
      setSummaryError('Date To cannot be earlier than Date From.');
      return;
    }

    summaryAbortRef.current?.abort();
    const controller = new AbortController();
    summaryAbortRef.current = controller;

    setSummaryError(null);
    setSummaryLoading(true);
    hydratedHourlyRef.current = true;

    const requestLocationNames = [...selectedLocations];
    const requestLocationLabel = formatLocationsLabel(requestLocationNames);
    const isMultiSelection = requestLocationNames.length === 0 || requestLocationNames.length > 1;

    // Kick off non-blocking Hourly Sold Trend fetch in parallel
    void fetchMenuItemHourly({
      locationName: requestLocationLabel,
      locationNames: requestLocationNames,
      dateFrom,
      dateTo,
    });

    try {
      const res = await fetch('/api/reports/menu-item/summary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          locationName: requestLocationLabel,
          locationNames: requestLocationNames,
          dateFrom,
          dateTo,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate Menu Item Summary report.');
      }

      if (controller.signal.aborted) return;

      const loadedTrend: MenuItemDailyTrendRow[] = data.dailyTrend ?? [];
      const loadedStoreTrend: MenuItemStoreTrendRow[] = data.storeTrend ?? [];
      setSummaryRows(data.rows ?? []);
      setDailyTrend(loadedTrend);
      setStoreTrend(loadedStoreTrend);
      setMajorGroups(data.majorGroups ?? []);
      setFamilyGroups(data.familyGroups ?? []);
      setSelectedMajorGroup('');
      setSelectedFamilyGroup('');
      setSummarySearch('');
      if (isMultiSelection && loadedStoreTrend.length > 0) {
        setTrendGranularity('store');
        setTrendSortOrder('desc');
      } else {
        setTrendGranularity(loadedTrend.length > 45 ? 'monthly' : 'daily');
        setTrendSortOrder('chronological');
      }
      setSummaryLoadedFilters({
        locationName: data.filters?.locationName ?? requestLocationLabel,
        locationNames: requestLocationNames,
        dateFrom,
        dateTo,
        dataSource: data.dataSource as MenuItemDataSource | undefined,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setSummaryError((err as Error).message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setSummaryLoading(false);
      }
    }
  }

  // Generate Tab 3: Menu Item by FOC (REVENUECENTERNAME = 'FOC WASTE' + Marketing FOC OrderTypes)
  async function handleGenerateFoc() {
    if (stores.length === 0) {
      setFocError('Please wait for stores to load.');
      return;
    }
    if (!dateFrom || !dateTo) {
      setFocError('Please select both Date From and Date To.');
      return;
    }
    if (dateTo < dateFrom) {
      setFocError('Date To cannot be earlier than Date From.');
      return;
    }

    focAbortRef.current?.abort();
    const controller = new AbortController();
    focAbortRef.current = controller;

    setFocError(null);
    setFocLoading(true);

    const requestLocationNames = [...selectedLocations];
    const requestLocationLabel = formatLocationsLabel(requestLocationNames);

    try {
      const res = await fetch('/api/reports/menu-item/by-foc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          locationName: requestLocationLabel,
          locationNames: requestLocationNames,
          dateFrom,
          dateTo,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate Menu Item by FOC report.');
      }

      if (controller.signal.aborted) return;

      setFocRows(data.rows ?? []);
      setSelectedFocStoreFilter('');
      setFocSearch('');
      setFocLoadedFilters({
        locationName: data.filters?.locationName ?? requestLocationLabel,
        locationNames: requestLocationNames,
        dateFrom,
        dateTo,
        dataSource: data.dataSource as MenuItemDataSource | undefined,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setFocError((err as Error).message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setFocLoading(false);
      }
    }
  }

  // ============================================================================
  // TAB 1 COMPUTATIONS: PIVOT MATRIX BY SALES TYPE
  // ============================================================================

  const selectedSalesTypeSet = useMemo(
    () => new Set(selectedSalesTypes),
    [selectedSalesTypes]
  );

  const visibleSalesTypes = useMemo(() => {
    if (selectedSalesTypes.length > 0) {
      const matched = salesTypes.filter((st) => selectedSalesTypeSet.has(st));
      if (matched.length > 0) return matched;
    }
    return salesTypes;
  }, [salesTypes, selectedSalesTypes, selectedSalesTypeSet]);

  const selectedSalesTypesExportLabel =
    selectedSalesTypes.length > 0 ? visibleSalesTypes.join(', ') : '';

  const { pivotedRows, pivotColumnTotals, pivotGrandTotal } = useMemo(() => {
    const query = salesTypeSearch.trim().toLowerCase();
    const itemMap = new Map<string, PivotedMenuItemRow>();
    const hasSalesTypeFilter = selectedSalesTypes.length > 0;

    for (const r of salesTypeRows) {
      if (hasSalesTypeFilter && !selectedSalesTypeSet.has(r.salesType)) {
        continue;
      }

      if (
        query &&
        !r.itemNumber.toLowerCase().includes(query) &&
        !r.itemName.toLowerCase().includes(query) &&
        !r.salesType.toLowerCase().includes(query)
      ) {
        continue;
      }

      const key = `${r.itemNumber}||${r.itemName}`;
      let entry = itemMap.get(key);
      if (!entry) {
        entry = {
          itemNumber: r.itemNumber,
          itemName: r.itemName,
          bySalesType: {},
          rowTotal: { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 },
        };
        itemMap.set(key, entry);
      }

      const stMetrics = entry.bySalesType[r.salesType] ?? {
        qty: 0,
        grossAmount: 0,
        itemDiscount: 0,
        netSales: 0,
      };
      stMetrics.qty += r.qty;
      stMetrics.grossAmount += r.grossAmount;
      stMetrics.itemDiscount += r.itemDiscount;
      stMetrics.netSales += r.netSales;
      entry.bySalesType[r.salesType] = stMetrics;

      entry.rowTotal.qty += r.qty;
      entry.rowTotal.grossAmount += r.grossAmount;
      entry.rowTotal.itemDiscount += r.itemDiscount;
      entry.rowTotal.netSales += r.netSales;
    }

    let sortedItems = Array.from(itemMap.values()).sort((a, b) => {
      const numA = Number(a.itemNumber);
      const numB = Number(b.itemNumber);
      if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
        return numA - numB;
      }
      return a.itemNumber.localeCompare(b.itemNumber);
    });

    if (hideZeroItems) {
      sortedItems = sortedItems.filter(
        (item) => !isZeroValue(item.rowTotal.qty) || !isZeroValue(item.rowTotal.netSales)
      );
    }

    const colTotals: Record<string, MenuItemMetrics> = {};
    for (const st of visibleSalesTypes) {
      colTotals[st] = { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 };
    }

    const grand: MenuItemMetrics = { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 };

    for (const item of sortedItems) {
      for (const st of visibleSalesTypes) {
        const m = item.bySalesType[st];
        if (m && colTotals[st]) {
          colTotals[st].qty += m.qty;
          colTotals[st].grossAmount += m.grossAmount;
          colTotals[st].itemDiscount += m.itemDiscount;
          colTotals[st].netSales += m.netSales;
        }
      }
      grand.qty += item.rowTotal.qty;
      grand.grossAmount += item.rowTotal.grossAmount;
      grand.itemDiscount += item.rowTotal.itemDiscount;
      grand.netSales += item.rowTotal.netSales;
    }

    return {
      pivotedRows: sortedItems,
      pivotColumnTotals: colTotals,
      pivotGrandTotal: grand,
    };
  }, [
    salesTypeRows,
    visibleSalesTypes,
    selectedSalesTypes,
    selectedSalesTypeSet,
    salesTypeSearch,
    hideZeroItems,
  ]);

  // ============================================================================
  // TAB 2 COMPUTATIONS: SUMMARY, CHARTS & ANALYTICS
  // ============================================================================

  const availableFamilyGroups = useMemo(() => {
    if (!selectedMajorGroup) return familyGroups;
    const set = new Set<string>();
    for (const r of summaryRows) {
      if (r.majorGroup === selectedMajorGroup && r.familyGroup) {
        set.add(r.familyGroup);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [summaryRows, selectedMajorGroup, familyGroups]);

  const filteredSummaryRows = useMemo(() => {
    const query = summarySearch.trim().toLowerCase();
    return summaryRows.filter((r) => {
      if (selectedMajorGroup && r.majorGroup !== selectedMajorGroup) return false;
      if (selectedFamilyGroup && r.familyGroup !== selectedFamilyGroup) return false;
      if (hideZeroItems && isZeroValue(r.qty) && isZeroValue(r.netSales)) return false;
      if (
        query &&
        !r.itemNumber.toLowerCase().includes(query) &&
        !r.itemName.toLowerCase().includes(query) &&
        !r.majorGroup.toLowerCase().includes(query) &&
        !r.familyGroup.toLowerCase().includes(query)
      ) {
        return false;
      }
      return true;
    });
  }, [summaryRows, selectedMajorGroup, selectedFamilyGroup, summarySearch, hideZeroItems]);

  const summaryVisibleTotals = useMemo(() => {
    return filteredSummaryRows.reduce<MenuItemMetrics>(
      (acc, r) => ({
        qty: acc.qty + r.qty,
        grossAmount: acc.grossAmount + r.grossAmount,
        itemDiscount: acc.itemDiscount + r.itemDiscount,
        netSales: acc.netSales + r.netSales,
      }),
      { ...emptyMetrics }
    );
  }, [filteredSummaryRows]);

  const top10Items = useMemo(() => {
    return [...filteredSummaryRows]
      .sort((a, b) =>
        topItemsMetric === 'netSales' ? b.netSales - a.netSales : b.qty - a.qty
      )
      .slice(0, 10);
  }, [filteredSummaryRows, topItemsMetric]);

  const majorGroupBreakdown = useMemo(() => {
    const totalAllNet = summaryRows.reduce((s, r) => s + r.netSales, 0);
    const map = new Map<
      string,
      { majorGroup: string; itemCount: number; qty: number; grossAmount: number; netSales: number }
    >();

    for (const r of summaryRows) {
      const key = r.majorGroup || 'Uncategorized';
      const existing = map.get(key) ?? {
        majorGroup: key,
        itemCount: 0,
        qty: 0,
        grossAmount: 0,
        netSales: 0,
      };
      existing.itemCount += 1;
      existing.qty += r.qty;
      existing.grossAmount += r.grossAmount;
      existing.netSales += r.netSales;
      map.set(key, existing);
    }

    return Array.from(map.values())
      .sort((a, b) => b.netSales - a.netSales)
      .map((g) => ({
        ...g,
        sharePct: totalAllNet > 0 ? (g.netSales / totalAllNet) * 100 : 0,
      }));
  }, [summaryRows]);

  const isAllStoresSummaryLoaded =
    (summaryLoadedFilters?.locationName === 'ALL' ||
      (summaryLoadedFilters?.locationNames?.length ?? 0) > 1) &&
    storeTrend.length > 0;
  const effectiveTrendGranularity: TrendGranularity =
    trendGranularity === 'store' && !isAllStoresSummaryLoaded ? 'daily' : trendGranularity;

  const trendSeries = useMemo(() => {
    let baseSeries: Array<{
      periodKey: string;
      shortLabel: string;
      fullLabel: string;
      activeDays?: number;
      qty: number;
      grossAmount: number;
      itemDiscount: number;
      netSales: number;
    }>;

    if (effectiveTrendGranularity === 'store') {
      baseSeries = storeTrend
        .map((st) => ({
          periodKey: st.locationName,
          shortLabel: getShortStoreLabel(st.locationName),
          fullLabel: st.locationName,
          activeDays: st.activeDays,
          qty: st.qty,
          grossAmount: st.grossAmount,
          itemDiscount: st.itemDiscount,
          netSales: st.netSales,
        }))
        .sort((a, b) => a.fullLabel.localeCompare(b.fullLabel));
    } else if (effectiveTrendGranularity === 'daily') {
      baseSeries = dailyTrend.map((d) => ({
        periodKey: d.businessDate,
        shortLabel: formatShortDate(d.businessDate),
        fullLabel: formatFullDate(d.businessDate),
        qty: d.qty,
        grossAmount: d.grossAmount,
        itemDiscount: d.itemDiscount,
        netSales: d.netSales,
      }));
    } else {
      const monthMap = new Map<
        string,
        { qty: number; grossAmount: number; itemDiscount: number; netSales: number }
      >();
      for (const d of dailyTrend) {
        const monthKey = d.businessDate.slice(0, 7);
        const curr = monthMap.get(monthKey) ?? {
          qty: 0,
          grossAmount: 0,
          itemDiscount: 0,
          netSales: 0,
        };
        curr.qty += d.qty;
        curr.grossAmount += d.grossAmount;
        curr.itemDiscount += d.itemDiscount;
        curr.netSales += d.netSales;
        monthMap.set(monthKey, curr);
      }

      baseSeries = Array.from(monthMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([monthKey, m]) => ({
          periodKey: monthKey,
          shortLabel: formatShortDate(monthKey),
          fullLabel: formatFullDate(monthKey),
          ...m,
        }));
    }

    if (trendSortOrder === 'chronological') {
      return baseSeries;
    }

    return [...baseSeries].sort((a, b) => {
      const valA = trendMetric === 'netSales' ? a.netSales : a.qty;
      const valB = trendMetric === 'netSales' ? b.netSales : b.qty;
      return trendSortOrder === 'desc' ? valB - valA : valA - valB;
    });
  }, [dailyTrend, storeTrend, effectiveTrendGranularity, trendSortOrder, trendMetric]);

  const trendStats = useMemo(() => {
    if (trendSeries.length === 0) {
      return {
        maxVal: 0,
        avgVal: 0,
        peakLabel: '—',
        peakKey: '',
        peakVal: 0,
        axisMax: 100,
        ticks: [100, 75, 50, 25, 0],
      };
    }
    let maxVal = 0;
    let sumVal = 0;
    let peakLabel = '';
    let peakKey = '';
    for (const pt of trendSeries) {
      const val = trendMetric === 'netSales' ? pt.netSales : pt.qty;
      sumVal += val;
      if (val >= maxVal) {
        maxVal = val;
        peakLabel = pt.fullLabel;
        peakKey = pt.periodKey;
      }
    }
    const { axisMax, ticks } = computeNiceAxisScale(maxVal);
    return {
      maxVal,
      avgVal: sumVal / trendSeries.length,
      peakLabel,
      peakKey,
      peakVal: maxVal,
      axisMax,
      ticks,
    };
  }, [trendSeries, trendMetric]);

  const topSellingItemOverall = useMemo(() => {
    if (filteredSummaryRows.length === 0) return null;
    return [...filteredSummaryRows].sort((a, b) => b.netSales - a.netSales)[0] ?? null;
  }, [filteredSummaryRows]);

  // ============================================================================
  // TAB 3 COMPUTATIONS: MENU ITEM BY FOC (GROUPED BY LOCATIONNAME)
  // ============================================================================

  const selectedFocOrderTypeSet = useMemo(
    () => new Set(selectedFocOrderTypes),
    [selectedFocOrderTypes]
  );

  const availableFocLocations = useMemo(() => {
    const set = new Set<string>();
    for (const r of focRows) {
      if (r.locationName) set.add(r.locationName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [focRows]);

  const filteredFocRows = useMemo(() => {
    const q = focSearch.trim().toLowerCase();
    const hasOtFilter = selectedFocOrderTypes.length > 0;
    return focRows.filter((r) => {
      if (hasOtFilter && !selectedFocOrderTypeSet.has(r.orderTypeName)) return false;
      if (selectedFocStoreFilter && r.locationName !== selectedFocStoreFilter) return false;
      if (
        q &&
        !r.locationName.toLowerCase().includes(q) &&
        !r.orderTypeName.toLowerCase().includes(q) &&
        !r.itemNumber.toLowerCase().includes(q) &&
        !r.itemName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    focRows,
    selectedFocOrderTypes,
    selectedFocOrderTypeSet,
    selectedFocStoreFilter,
    focSearch,
  ]);

  const focGroupedByStore = useMemo(() => {
    const map = new Map<
      string,
      { locationName: string; rows: MenuItemFocRow[]; subtotal: MenuItemMetrics }
    >();

    for (const r of filteredFocRows) {
      const loc = r.locationName || 'Unspecified Store';
      let group = map.get(loc);
      if (!group) {
        group = {
          locationName: loc,
          rows: [],
          subtotal: { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 },
        };
        map.set(loc, group);
      }
      group.rows.push(r);
      group.subtotal.qty += r.qty;
      group.subtotal.grossAmount += r.grossAmount;
      group.subtotal.itemDiscount += r.itemDiscount;
      group.subtotal.netSales += r.netSales;
    }

    return Array.from(map.values())
      .sort((a, b) => a.locationName.localeCompare(b.locationName))
      .map((g) => ({
        ...g,
        rows: [...g.rows].sort(
          (a, b) =>
            a.orderTypeName.localeCompare(b.orderTypeName) ||
            a.itemNumber.localeCompare(b.itemNumber, undefined, { numeric: true })
        ),
      }));
  }, [filteredFocRows]);

  const focVisibleTotals = useMemo(() => {
    const orderTypeQtyMap = new Map<string, number>();
    const uniqueItems = new Set<string>();
    const totals: MenuItemMetrics = { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 };

    for (const r of filteredFocRows) {
      totals.qty += r.qty;
      totals.grossAmount += r.grossAmount;
      totals.itemDiscount += r.itemDiscount;
      totals.netSales += r.netSales;
      if (r.itemNumber) uniqueItems.add(r.itemNumber);
      if (r.orderTypeName) {
        orderTypeQtyMap.set(
          r.orderTypeName,
          (orderTypeQtyMap.get(r.orderTypeName) ?? 0) + r.qty
        );
      }
    }

    let topOrderType = '';
    let topOrderTypeQty = 0;
    for (const [ot, qty] of orderTypeQtyMap.entries()) {
      if (qty > topOrderTypeQty) {
        topOrderTypeQty = qty;
        topOrderType = ot;
      }
    }

    return {
      ...totals,
      uniqueItemCount: uniqueItems.size,
      activeOrderTypeCount: orderTypeQtyMap.size,
      topOrderType,
      topOrderTypeQty,
    };
  }, [filteredFocRows]);

  const focOrderTypeExportLabel =
    selectedFocOrderTypes.length > 0 ? selectedFocOrderTypes.join(', ') : '';

  const isLoadingCurrentTab =
    activeTab === 'sales-type'
      ? salesTypeLoading
      : activeTab === 'summary'
      ? summaryLoading
      : focLoading;

  return (
    <div className="system-sales-workspace menuitem-workspace">
      {/* Workspace Header & Side-by-Side View Mode Tabs */}
      <div className="menuitem-header-bar mb-3">
        <div className="d-flex align-items-center gap-3 min-w-0">
          <div className="bom-header-icon-badge d-flex align-items-center justify-content-center rounded-3 flex-shrink-0">
            <UtensilsCrossed size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="h5 fw-bold mb-0 bom-main-heading">Menu Item Sales &amp; Analytics</h2>
            <p className="menuitem-subtitle mb-0">
              Analyze store product performance across sales channels, visual summaries, and Marketing FOC redemptions.
            </p>
          </div>
        </div>

        {/* View Mode Tabs (Always side-by-side) */}
        <div className="menuitem-tab-switcher flex-shrink-0" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sales-type'}
            className={`menuitem-tab-btn ${activeTab === 'sales-type' ? 'active' : ''}`}
            onClick={() => setActiveTab('sales-type')}
          >
            <ShoppingBag size={15} />
            <span>Menu Item by Sales Type</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'foc'}
            className={`menuitem-tab-btn ${activeTab === 'foc' ? 'active' : ''}`}
            onClick={() => setActiveTab('foc')}
          >
            <Gift size={15} />
            <span>Menu Item by FOC</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'summary'}
            className={`menuitem-tab-btn ${activeTab === 'summary' ? 'active' : ''}`}
            onClick={() => setActiveTab('summary')}
          >
            <Layers3 size={15} />
            <span>Menu Item Summary</span>
          </button>
        </div>
      </div>

      {/* Unified Cohesive Filter Bar */}
      <div className="menuitem-unified-filter-bar mb-3">
        <div className="menuitem-filter-bar-row">
          {/* Store / Location */}
          <div className="menuitem-filter-group menuitem-filter-store">
            <label htmlFor="menuitem-store-select" className="menuitem-filter-label">
              Store / Location
            </label>
            <div className="menuitem-input-with-icon">
              <StoreIcon size={15} className="menuitem-input-left-icon" />
              <StoreMultiSelect
                id="menuitem-store-select"
                inputClassName="form-select menuitem-filter-control"
                stores={stores}
                value={selectedLocations}
                onChange={setSelectedLocations}
                disabled={isLoadingCurrentTab}
                allOptionLabel="ALL STORES (Consolidated)"
              />
            </div>
          </div>

          {/* Date Range Group (Date From + Date To) */}
          <div className="menuitem-filter-group menuitem-filter-dates">
            <label htmlFor="menuitem-date-from" className="menuitem-filter-label">
              Business Date Range
            </label>
            <div className="menuitem-date-range-capsule">
              <div className="menuitem-date-field">
                <CalendarDays size={15} className="menuitem-input-left-icon" />
                <input
                  id="menuitem-date-from"
                  type="date"
                  className="form-control menuitem-date-input"
                  value={dateFrom}
                  max={todayString()}
                  onChange={(e) => setDateFrom(e.target.value)}
                  disabled={isLoadingCurrentTab}
                  aria-label="Date From"
                />
              </div>
              <span className="menuitem-date-range-sep">to</span>
              <div className="menuitem-date-field">
                <CalendarDays size={15} className="menuitem-input-left-icon" />
                <input
                  id="menuitem-date-to"
                  type="date"
                  className="form-control menuitem-date-input"
                  value={dateTo}
                  max={todayString()}
                  onChange={(e) => setDateTo(e.target.value)}
                  disabled={isLoadingCurrentTab}
                  aria-label="Date To"
                />
              </div>
            </div>
          </div>

          {/* Refined Generate CTA Button */}
          <div className="menuitem-filter-cta">
            <button
              type="button"
              className="btn menuitem-generate-btn d-inline-flex align-items-center justify-content-center gap-2"
              onClick={
                activeTab === 'sales-type'
                  ? handleGenerateSalesType
                  : activeTab === 'summary'
                  ? handleGenerateSummary
                  : handleGenerateFoc
              }
              disabled={isLoadingCurrentTab || stores.length === 0 || !dateFrom || !dateTo}
            >
              <RefreshCw size={15} className={isLoadingCurrentTab ? 'spin' : ''} />
              <span>
                {isLoadingCurrentTab
                  ? 'Generating...'
                  : activeTab === 'sales-type'
                  ? 'Generate Matrix'
                  : activeTab === 'summary'
                  ? 'Generate Summary'
                  : 'Generate FOC'}
              </span>
            </button>
          </div>
        </div>

        {activeTab === 'sales-type' && salesTypeError && (
          <div className="alert alert-danger py-2 small mt-3 mb-0 rounded-3" role="alert">
            {salesTypeError}
          </div>
        )}

        {activeTab === 'summary' && summaryError && (
          <div className="alert alert-danger py-2 small mt-3 mb-0 rounded-3" role="alert">
            {summaryError}
          </div>
        )}

        {activeTab === 'foc' && focError && (
          <div className="alert alert-danger py-2 small mt-3 mb-0 rounded-3" role="alert">
            {focError}
          </div>
        )}
      </div>

      {/* ===================================================================
          TAB 1: MENU ITEM BY SALES TYPE (PIVOT MATRIX)
          =================================================================== */}
      {activeTab === 'sales-type' && (
        <>
          {salesTypeLoadedFilters ? (
            <div className="d-flex flex-column gap-3">
              {/* 4 Flat, Responsive KPI Summary Cards */}
              <div className="row g-3">
                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="menuitem-kpi-label">Total Qty Sold</div>
                    <div className="menuitem-kpi-value">
                      {formatQty(pivotGrandTotal.qty)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      Across {pivotedRows.length} unique menu item(s)
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="menuitem-kpi-label">Amt Total (Gross)</div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(pivotGrandTotal.grossAmount)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      Line total before VAT/discount split
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="menuitem-kpi-label">Total Item Discount</div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(pivotGrandTotal.itemDiscount)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      VAT, SC, PWD, Emp &amp; Nat&apos;l Athlete
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="menuitem-kpi-label">Total Net Sales</div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(pivotGrandTotal.netSales)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      {visibleSalesTypes.length} active sales type channel(s)
                    </div>
                  </div>
                </div>
              </div>

              {/* Responsive Action, Filter & Export Toolbar */}
              <div className="menuitem-toolbar-bar">
                <div className="menuitem-toolbar-meta">
                  <span className="menuitem-meta-pill">
                    Store:{' '}
                    <strong>
                      {salesTypeLoadedFilters.locationName === 'ALL'
                        ? 'ALL STORES (Consolidated)'
                        : salesTypeLoadedFilters.locationName}
                    </strong>
                  </span>
                  <span className="menuitem-meta-pill">
                    Period: <strong>{salesTypeLoadedFilters.dateFrom}</strong> to{' '}
                    <strong>{salesTypeLoadedFilters.dateTo}</strong>
                  </span>
                  <span className="menuitem-meta-pill">
                    Items: <strong>{pivotedRows.length}</strong>
                  </span>
                  <span
                    className="menuitem-meta-pill menuitem-meta-pill-channels"
                    title={visibleSalesTypes.join(', ') || 'None'}
                  >
                    Channels: <strong>{visibleSalesTypes.join(', ') || 'None'}</strong>
                  </span>
                  {formatDataSourceLabel(salesTypeLoadedFilters.dataSource) && (
                    <span className="menuitem-meta-pill">
                      Source: <strong>{formatDataSourceLabel(salesTypeLoadedFilters.dataSource)}</strong>
                    </span>
                  )}
                </div>

                <div className="menuitem-toolbar-actions">
                  {/* Hide Zero-Value Items Toggle */}
                  <button
                    type="button"
                    className={`btn btn-sm menuitem-toggle-zero-btn d-inline-flex align-items-center gap-2 ${
                      hideZeroItems ? 'active' : ''
                    }`}
                    onClick={() => setHideZeroItems((v) => !v)}
                    title="Hide items with zero sales in the selected period"
                  >
                    <EyeOff size={14} className="flex-shrink-0" />
                    <span>{hideZeroItems ? 'Zero Items Hidden' : 'Hide Zero Items'}</span>
                  </button>

                  {/* Multi-Select Sales Type Channel Filter */}
                  <SalesTypeMultiSelect
                    salesTypes={salesTypes}
                    value={selectedSalesTypes}
                    onChange={setSelectedSalesTypes}
                    disabled={salesTypes.length === 0}
                  />

                  {/* Instant Keyword Search */}
                  <div className="menuitem-search-box">
                    <Search size={14} className="menuitem-search-icon" />
                    <input
                      type="text"
                      className="form-control form-control-sm menuitem-search-input"
                      placeholder="Search item # or item name..."
                      value={salesTypeSearch}
                      onChange={(e) => setSalesTypeSearch(e.target.value)}
                    />
                    {salesTypeSearch && (
                      <button
                        type="button"
                        className="menuitem-search-clear"
                        onClick={() => setSalesTypeSearch('')}
                        title="Clear search"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {/* Export Buttons Group */}
                  <div className="d-inline-flex align-items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-excel btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemPivotToExcel(
                          pivotedRows,
                          visibleSalesTypes,
                          pivotColumnTotals,
                          pivotGrandTotal,
                          salesTypeLoadedFilters,
                          selectedSalesTypesExportLabel
                        )
                      }
                      disabled={pivotedRows.length === 0}
                      title="Download Pivot Matrix Excel Workbook (.xlsx)"
                    >
                      <FileSpreadsheet size={15} />
                      <span>Excel (.xlsx)</span>
                    </button>

                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-pdf btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemPivotToPdf(
                          pivotedRows,
                          visibleSalesTypes,
                          pivotColumnTotals,
                          pivotGrandTotal,
                          salesTypeLoadedFilters,
                          selectedSalesTypesExportLabel
                        )
                      }
                      disabled={pivotedRows.length === 0}
                      title="Download Printable Pivot Matrix PDF"
                    >
                      <FileText size={15} />
                      <span>PDF</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 2-Tier Pivot Matrix Table Card */}
              <div className="menuitem-table-card">
                <div className="table-responsive rof-grid-scroll-container menuitem-pivot-scroll-container">
                  <table className="table align-middle mb-0 bom-data-table menuitem-pivot-table">
                    <thead>
                      {/* Tier 1: Clean Light-Gray Group Headers */}
                      <tr className="menuitem-pivot-tier1">
                        <th
                          rowSpan={2}
                          className="menuitem-sticky-col menuitem-sticky-col-1"
                        >
                          ITEM NUMBER
                        </th>
                        <th
                          rowSpan={2}
                          className="menuitem-sticky-col menuitem-sticky-col-2"
                        >
                          ITEM NAME
                        </th>
                        {visibleSalesTypes.map((st) => (
                          <th
                            key={st}
                            colSpan={4}
                            className="text-center menuitem-salestype-group-header"
                          >
                            {st}
                          </th>
                        ))}
                        <th
                          colSpan={4}
                          className="text-center menuitem-total-group-header"
                        >
                          TOTAL
                        </th>
                      </tr>

                      {/* Tier 2: Sub-column Headers */}
                      <tr className="menuitem-pivot-tier2">
                        {visibleSalesTypes.map((st) => (
                          <SubHeaderCells key={`sub-${st}`} prefix={st} />
                        ))}
                        <SubHeaderCells prefix="TOTAL" isTotalGroup />
                      </tr>
                    </thead>

                    <tbody>
                      {pivotedRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={2 + (visibleSalesTypes.length + 1) * 4}
                            className="text-center py-5 menuitem-empty-state"
                          >
                            No Menu Item by Sales Type records found for the selected store and filters.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {pivotedRows.map((item) => (
                            <tr key={`${item.itemNumber}-${item.itemName}`}>
                              <td className="menuitem-sticky-col menuitem-sticky-col-1 menuitem-code-cell text-nowrap">
                                <span className="menuitem-code-badge">{item.itemNumber}</span>
                              </td>
                              <td
                                className="menuitem-sticky-col menuitem-sticky-col-2 menuitem-name-cell text-truncate"
                                title={item.itemName}
                              >
                                {item.itemName}
                              </td>

                              {visibleSalesTypes.map((st) => (
                                <MetricCells
                                  key={`${item.itemNumber}-${st}`}
                                  metrics={item.bySalesType[st]}
                                />
                              ))}

                              {/* Row Total Group */}
                              <MetricCells
                                metrics={item.rowTotal}
                                isRowTotal
                              />
                            </tr>
                          ))}

                          {/* Sticky TOTAL Footer Row */}
                          <tr className="rof-total-row fw-bold">
                            <td className="menuitem-sticky-col menuitem-sticky-col-1 bom-charcoal-text">
                              TOTAL
                            </td>
                            <td className="menuitem-sticky-col menuitem-sticky-col-2 menuitem-footer-count">
                              {pivotedRows.length} Item(s)
                            </td>
                            {visibleSalesTypes.map((st) => (
                              <MetricCells
                                key={`tot-${st}`}
                                metrics={pivotColumnTotals[st]}
                                isFooterTotal
                              />
                            ))}
                            <MetricCells
                              metrics={pivotGrandTotal}
                              isFooterTotal
                              isRowTotal
                            />
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            !salesTypeLoading && (
              <div className="system-sales-placeholder mt-2">
                <ShoppingBag size={36} className="mb-2 bom-charcoal-text" />
                <h5 className="fw-bold bom-main-heading">
                  Ready to Generate Menu Item by Sales Type (Pivot Matrix)
                </h5>
                <p className="menuitem-placeholder-copy">
                  Select a store location and business date range above, then click{' '}
                  <strong>Generate Matrix</strong> to view side-by-side sales channel columns with Qty, Amt Total, Discount, and Net Sales per item.
                </p>
              </div>
            )
          )}
        </>
      )}

      {/* ===================================================================
          TAB 2: MENU ITEM SUMMARY (KPI + GRAPHICAL REPORT + TABLE)
          =================================================================== */}
      {activeTab === 'summary' && (
        <>
          {summaryLoadedFilters ? (
            <div className="d-flex flex-column gap-3">
              {/* 4 Flat, Responsive Executive KPI Cards */}
              <div className="row g-3">
                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Total Qty Sold</span>
                      <ShoppingBag size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      {formatQty(summaryVisibleTotals.qty)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      {filteredSummaryRows.length} item(s) • Avg{' '}
                      {formatQty(
                        dailyTrend.length > 0
                          ? summaryVisibleTotals.qty / dailyTrend.length
                          : 0
                      )}
                      /day
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Amt Total (Gross)</span>
                      <BarChart3 size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(summaryVisibleTotals.grossAmount)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      Across {dailyTrend.length} active business day(s)
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Total Item Discount</span>
                      <CalendarDays size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(summaryVisibleTotals.itemDiscount)}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      {summaryVisibleTotals.grossAmount > 0
                        ? `${(
                            (summaryVisibleTotals.itemDiscount /
                              summaryVisibleTotals.grossAmount) *
                            100
                          ).toFixed(2)}% of gross sales`
                        : '0.00% of gross sales'}
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Total Net Sales</span>
                      <TrendingUp size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      ₱{formatMoney(summaryVisibleTotals.netSales)}
                    </div>
                    <div
                      className="menuitem-kpi-subtext text-truncate"
                      title={
                        topSellingItemOverall
                          ? `Top Item: ${topSellingItemOverall.itemName} (₱${formatMoney(
                              topSellingItemOverall.netSales
                            )})`
                          : ''
                      }
                    >
                      {topSellingItemOverall
                        ? `Top: ${topSellingItemOverall.itemName}`
                        : 'No sales recorded'}
                    </div>
                  </div>
                </div>
              </div>

              {/* =========================================================
                  GRAPHICAL REPORT SECTION (TREND + TOP 10 + CATEGORY SHARE)
                  ========================================================= */}
              <div className="menuitem-flat-panel p-3 p-md-4">
                <div className="d-flex flex-column flex-xl-row align-items-xl-center justify-content-between gap-3 pb-3 mb-3 border-bottom">
                  <div>
                    <div className="d-flex align-items-center gap-2 flex-wrap">
                      <TrendingUp size={18} className="bom-charcoal-text" />
                      <h3 className="h6 fw-bold mb-0 bom-main-heading">
                        {effectiveTrendGranularity === 'store'
                          ? 'Daily Menu Item Sales Trend (Per Store)'
                          : effectiveTrendGranularity === 'monthly'
                          ? 'Monthly Menu Item Sales Trend'
                          : 'Daily Menu Item Sales Trend'}
                      </h3>
                      <span className="menuitem-meta-pill">
                        {summaryLoadedFilters.locationName === 'ALL'
                          ? `ALL STORES (${storeTrend.length} Active Store${
                              storeTrend.length === 1 ? '' : 's'
                            })`
                          : summaryLoadedFilters.locationName}
                      </span>

                      {/* Subtle Info Icon with Tooltip instead of full-width instruction banner */}
                      <div
                        className="menuitem-info-trigger-wrap"
                        onMouseEnter={() => setShowChartInfo(true)}
                        onMouseLeave={() => setShowChartInfo(false)}
                      >
                        <button
                          type="button"
                          className="menuitem-info-icon-btn"
                          onClick={() => setShowChartInfo((v) => !v)}
                          aria-label="Chart interaction tips"
                        >
                          <Info size={14} />
                        </button>
                        {showChartInfo && (
                          <div className="menuitem-info-popover" role="tooltip">
                            {effectiveTrendGranularity === 'store'
                              ? 'Hover over any store bar to inspect Active Days, Qty Sold, Gross Amount, Discount, and Net Sales. Switch to Daily or Monthly View for consolidated time trends.'
                              : 'Hover over any bar to inspect Date, Qty Sold, Gross Amount, Discount, and Net Sales. Use the sort controls to rank bars by highest or lowest sales.'}
                          </div>
                        )}
                      </div>
                    </div>
                    <p className="menuitem-chart-subtext mb-0 mt-1">
                      {effectiveTrendGranularity === 'store'
                        ? 'Top Store'
                        : `Peak ${effectiveTrendGranularity === 'monthly' ? 'Month' : 'Day'}`}
                      : <strong>{trendStats.peakLabel}</strong> (
                      {trendMetric === 'netSales'
                        ? `₱${formatMoney(trendStats.peakVal)}`
                        : `${formatQty(trendStats.peakVal)} units`}
                      ) • Avg per{' '}
                      {effectiveTrendGranularity === 'store'
                        ? 'Store'
                        : effectiveTrendGranularity === 'monthly'
                        ? 'Month'
                        : 'Day'}
                      :{' '}
                      <strong>
                        {trendMetric === 'netSales'
                          ? `₱${formatMoney(trendStats.avgVal)}`
                          : `${formatQty(trendStats.avgVal)} units`}
                      </strong>
                    </p>
                  </div>

                  {/* Granularity, Metric, and Sort Toggles */}
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <div className="btn-group btn-group-sm" role="group" aria-label="Trend Sort Order">
                      <button
                        type="button"
                        className={`btn ${
                          trendSortOrder === 'chronological'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => setTrendSortOrder('chronological')}
                        title={
                          effectiveTrendGranularity === 'store'
                            ? 'Order alphabetically by store'
                            : 'Order chronologically by date'
                        }
                      >
                        {effectiveTrendGranularity === 'store' ? 'Store A–Z' : 'Date Order'}
                      </button>
                      <button
                        type="button"
                        className={`btn ${
                          trendSortOrder === 'desc'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => setTrendSortOrder('desc')}
                        title="Sort highest sales first"
                      >
                        Highest First
                      </button>
                      <button
                        type="button"
                        className={`btn ${
                          trendSortOrder === 'asc'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => setTrendSortOrder('asc')}
                        title="Sort lowest sales first"
                      >
                        Lowest First
                      </button>
                    </div>

                    <div className="btn-group btn-group-sm" role="group" aria-label="Trend Granularity">
                      {isAllStoresSummaryLoaded && (
                        <button
                          type="button"
                          className={`btn ${
                            effectiveTrendGranularity === 'store'
                              ? 'menuitem-seg-btn-active'
                              : 'menuitem-seg-btn'
                          }`}
                          onClick={() => {
                            setTrendGranularity('store');
                            setTrendSortOrder('desc');
                          }}
                        >
                          Per Store
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn ${
                          effectiveTrendGranularity === 'daily'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => {
                          setTrendGranularity('daily');
                          setTrendSortOrder('chronological');
                        }}
                      >
                        Daily View
                      </button>
                      <button
                        type="button"
                        className={`btn ${
                          effectiveTrendGranularity === 'monthly'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => {
                          setTrendGranularity('monthly');
                          setTrendSortOrder('chronological');
                        }}
                      >
                        Monthly View
                      </button>
                    </div>

                    <div className="btn-group btn-group-sm" role="group" aria-label="Trend Metric">
                      <button
                        type="button"
                        className={`btn ${
                          trendMetric === 'netSales'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => setTrendMetric('netSales')}
                      >
                        Net Sales (₱)
                      </button>
                      <button
                        type="button"
                        className={`btn ${
                          trendMetric === 'qty'
                            ? 'menuitem-seg-btn-active'
                            : 'menuitem-seg-btn'
                        }`}
                        onClick={() => setTrendMetric('qty')}
                      >
                        Qty Sold
                      </button>
                    </div>
                  </div>
                </div>

                {/* Elevated Trend Bar Chart Container with Y-Axis, Dashed Gridlines & Floating Tooltip */}
                {trendSeries.length === 0 ? (
                  <div className="text-center py-4 menuitem-empty-state">
                    No daily trend data available for the selected period.
                  </div>
                ) : (
                  <div className="menuitem-chart-stage">
                    <div className="menuitem-chart-layout">
                      {/* Left Y-Axis Labels Column */}
                      <div className="menuitem-yaxis-col" aria-hidden="true">
                        {trendStats.ticks.map((tickVal, idx) => (
                          <div key={idx} className="menuitem-yaxis-label">
                            {formatAxisTick(tickVal, trendMetric)}
                          </div>
                        ))}
                      </div>

                      {/* Horizontally Scrollable Plot Area */}
                      <div className="menuitem-trend-bars-scroll">
                        <div
                          className="menuitem-plot-canvas"
                          style={{
                            minWidth: Math.max(trendSeries.length * 60, 480),
                          }}
                        >
                          {/* Subtle Dashed Horizontal Y-Axis Gridlines */}
                          <div className="menuitem-gridlines-layer" aria-hidden="true">
                            {trendStats.ticks.map((_, idx) => (
                              <div
                                key={idx}
                                className={`menuitem-gridline-row ${
                                  idx === trendStats.ticks.length - 1 ? 'baseline' : ''
                                }`}
                              />
                            ))}
                          </div>

                          {/* Data Bars Row (No overlapping inline labels, no gray background tracks) */}
                          <div className="menuitem-trend-bars-grid">
                            {trendSeries.map((pt, idx) => {
                              const val = trendMetric === 'netSales' ? pt.netSales : pt.qty;
                              const heightPct =
                                trendStats.axisMax > 0
                                  ? Math.min(
                                      100,
                                      Math.max((val / trendStats.axisMax) * 100, val > 0 ? 3 : 0)
                                    )
                                  : 0;
                              const isHovered = hoveredTrendIndex === idx;
                              const isPeak =
                                pt.periodKey === trendStats.peakKey && trendStats.peakVal > 0;
                              const tooltipAlignClass =
                                idx <= 1
                                  ? 'align-left'
                                  : idx >= trendSeries.length - 2
                                  ? 'align-right'
                                  : 'align-center';

                              return (
                                <div
                                  key={pt.periodKey}
                                  className={`menuitem-trend-bar-col ${
                                    isHovered ? 'hovered' : ''
                                  } ${isPeak ? 'is-peak' : ''}`}
                                  onMouseEnter={() => setHoveredTrendIndex(idx)}
                                  onMouseLeave={() => setHoveredTrendIndex(null)}
                                  onFocus={() => setHoveredTrendIndex(idx)}
                                  onBlur={() => setHoveredTrendIndex(null)}
                                  tabIndex={0}
                                  aria-label={`${pt.fullLabel}: Net Sales ₱${formatMoney(
                                    pt.netSales
                                  )}, Qty ${formatQty(pt.qty)}`}
                                >
                                  {/* Floating Modern Tooltip on Hover */}
                                  {isHovered && (
                                    <div
                                      className={`menuitem-bar-floating-tooltip ${tooltipAlignClass}`}
                                      role="tooltip"
                                    >
                                      <div className="menuitem-tooltip-header">
                                        <span>{pt.fullLabel}</span>
                                        {isPeak && (
                                          <span className="menuitem-tooltip-peak-tag">
                                            {effectiveTrendGranularity === 'store'
                                              ? 'TOP STORE'
                                              : 'PEAK'}
                                          </span>
                                        )}
                                      </div>
                                      {effectiveTrendGranularity === 'store' &&
                                        pt.activeDays !== undefined && (
                                          <div className="menuitem-tooltip-row">
                                            <span>Active Days</span>
                                            <strong>{pt.activeDays}</strong>
                                          </div>
                                        )}
                                      <div className="menuitem-tooltip-row">
                                        <span>Qty Sold</span>
                                        <strong>{formatQty(pt.qty)}</strong>
                                      </div>
                                      <div className="menuitem-tooltip-row">
                                        <span>Amt Total (Gross)</span>
                                        <strong>₱{formatMoney(pt.grossAmount)}</strong>
                                      </div>
                                      <div className="menuitem-tooltip-row">
                                        <span>Discount</span>
                                        <strong>₱{formatMoney(pt.itemDiscount)}</strong>
                                      </div>
                                      <div className="menuitem-tooltip-row menuitem-tooltip-net">
                                        <span>Net Sales</span>
                                        <strong>₱{formatMoney(pt.netSales)}</strong>
                                      </div>
                                    </div>
                                  )}

                                  {/* Bar Plot Area (No gray background track) */}
                                  <div className="menuitem-bar-plot-slot">
                                    <div
                                      className="menuitem-trend-bar-fill"
                                      style={{ height: `${heightPct}%` }}
                                    />
                                  </div>

                                  {/* Readable 12.5px X-Axis Date Label */}
                                  <div className="menuitem-trend-bar-label" title={pt.fullLabel}>
                                    {pt.shortLabel}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Hourly Sold Trend & Performance (Sold / Net Sales ₱ & Qty) */}
              <MenuItemHourlyTrendCard
                data={hourlyData}
                loading={hourlyLoading}
                error={hourlyError}
                loadedFilters={summaryLoadedFilters}
                selectedMajorGroup={selectedMajorGroup}
                metric={hourlyMetric}
                onChangeMetric={setHourlyMetric}
                rangeMode={hourlyRangeMode}
                onChangeRangeMode={setHourlyRangeMode}
                onRetry={() =>
                  void fetchMenuItemHourly({
                    locationName: summaryLoadedFilters.locationName,
                    locationNames: summaryLoadedFilters.locationNames,
                    dateFrom: summaryLoadedFilters.dateFrom,
                    dateTo: summaryLoadedFilters.dateTo,
                  })
                }
              />

              {/* Secondary Graphical Cards: Top 10 Menu Items + Major Group Category Share */}
              <div className="row g-3">
                {/* Top 10 Best-Selling Menu Items */}
                <div className="col-12 col-xl-7">
                  <div className="menuitem-flat-panel p-3 p-md-4 h-100">
                    <div className="d-flex flex-column flex-sm-row align-items-sm-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                      <div className="d-flex align-items-center gap-2">
                        <Award size={18} className="bom-charcoal-text" />
                        <div>
                          <h3 className="h6 fw-bold mb-0 bom-main-heading">
                            Top 10 Best-Selling Menu Items
                          </h3>
                          <span className="menuitem-chart-subtext">
                            {selectedMajorGroup
                              ? `Filtered by Major Group: ${selectedMajorGroup}`
                              : 'Ranked across all active categories'}
                          </span>
                        </div>
                      </div>

                      <div className="btn-group btn-group-sm" role="group">
                        <button
                          type="button"
                          className={`btn ${
                            topItemsMetric === 'netSales'
                              ? 'menuitem-seg-btn-active'
                              : 'menuitem-seg-btn'
                          }`}
                          onClick={() => setTopItemsMetric('netSales')}
                        >
                          By Net Sales
                        </button>
                        <button
                          type="button"
                          className={`btn ${
                            topItemsMetric === 'qty'
                              ? 'menuitem-seg-btn-active'
                              : 'menuitem-seg-btn'
                          }`}
                          onClick={() => setTopItemsMetric('qty')}
                        >
                          By Qty
                        </button>
                      </div>
                    </div>

                    {top10Items.length === 0 ? (
                      <div className="text-center py-4 menuitem-empty-state">
                        No items match the current filter.
                      </div>
                    ) : (
                      <div className="d-flex flex-column gap-2">
                        {top10Items.map((item, idx) => {
                          const maxTopVal =
                            topItemsMetric === 'netSales'
                              ? top10Items[0]?.netSales || 1
                              : top10Items[0]?.qty || 1;
                          const currVal =
                            topItemsMetric === 'netSales' ? item.netSales : item.qty;
                          const barPct = Math.max((currVal / maxTopVal) * 100, 3);
                          const sharePct =
                            topItemsMetric === 'netSales'
                              ? summaryVisibleTotals.netSales > 0
                                ? (item.netSales / summaryVisibleTotals.netSales) * 100
                                : 0
                              : summaryVisibleTotals.qty > 0
                              ? (item.qty / summaryVisibleTotals.qty) * 100
                              : 0;

                          return (
                            <div key={item.itemNumber} className="menuitem-rank-row">
                              <div className="d-flex align-items-center justify-content-between gap-2 mb-1 small">
                                <div className="d-flex align-items-center gap-2 min-w-0">
                                  <span className="menuitem-rank-badge">#{idx + 1}</span>
                                  <span className="menuitem-code-badge">{item.itemNumber}</span>
                                  <span
                                    className="fw-semibold bom-charcoal-text text-truncate"
                                    title={item.itemName}
                                  >
                                    {item.itemName}
                                  </span>
                                  <span className="menuitem-chart-subtext d-none d-md-inline">
                                    ({item.majorGroup})
                                  </span>
                                </div>
                                <div className="text-nowrap fw-bold bom-charcoal-text">
                                  {topItemsMetric === 'netSales'
                                    ? `₱${formatMoney(item.netSales)}`
                                    : `${formatQty(item.qty)} pcs`}{' '}
                                  <span className="menuitem-chart-subtext fw-normal">
                                    ({sharePct.toFixed(1)}%)
                                  </span>
                                </div>
                              </div>
                              <div className="menuitem-progress-track">
                                <div
                                  className="menuitem-progress-fill"
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Category Share by Major Group */}
                <div className="col-12 col-xl-5">
                  <div className="menuitem-flat-panel p-3 p-md-4 h-100">
                    <div className="d-flex align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                      <div className="d-flex align-items-center gap-2">
                        <PieChart size={18} className="bom-charcoal-text" />
                        <div>
                          <h3 className="h6 fw-bold mb-0 bom-main-heading">
                            Sales Share by Major Group
                          </h3>
                          <span className="menuitem-chart-subtext">
                            Click any category below to filter the report
                          </span>
                        </div>
                      </div>
                      {selectedMajorGroup && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary py-0 px-2"
                          onClick={() => {
                            setSelectedMajorGroup('');
                            setSelectedFamilyGroup('');
                          }}
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    {majorGroupBreakdown.length === 0 ? (
                      <div className="text-center py-4 menuitem-empty-state">
                        No category data available.
                      </div>
                    ) : (
                      <div className="d-flex flex-column gap-2">
                        {majorGroupBreakdown.map((cat) => {
                          const isSelected = selectedMajorGroup === cat.majorGroup;
                          return (
                            <button
                              key={cat.majorGroup}
                              type="button"
                              className={`menuitem-category-card text-start border rounded-3 p-2 ${
                                isSelected ? 'active' : ''
                              }`}
                              onClick={() => {
                                setSelectedMajorGroup((curr) =>
                                  curr === cat.majorGroup ? '' : cat.majorGroup
                                );
                                setSelectedFamilyGroup('');
                              }}
                            >
                              <div className="d-flex align-items-center justify-content-between gap-2 mb-1 small">
                                <div className="d-flex align-items-center gap-2">
                                  <span className="fw-bold bom-charcoal-text">
                                    {cat.majorGroup}
                                  </span>
                                  <span className="menuitem-meta-pill py-0 px-2">
                                    {cat.itemCount} items
                                  </span>
                                </div>
                                <div className="fw-bold bom-charcoal-text">
                                  ₱{formatMoney(cat.netSales)}{' '}
                                  <span className="menuitem-chart-subtext fw-semibold">
                                    ({cat.sharePct.toFixed(1)}%)
                                  </span>
                                </div>
                              </div>
                              <div className="menuitem-progress-track">
                                <div
                                  className="menuitem-progress-fill"
                                  style={{ width: `${Math.max(cat.sharePct, 2)}%` }}
                                />
                              </div>
                              <div className="d-flex justify-content-between menuitem-chart-subtext mt-1" style={{ fontSize: '12px' }}>
                                <span>Qty: {formatQty(cat.qty)}</span>
                                <span>Gross: ₱{formatMoney(cat.grossAmount)}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* =========================================================
                  DETAILED ITEM SUMMARY TABLE & TOOLBAR
                  ========================================================= */}
              <div className="menuitem-toolbar-bar">
                <div className="menuitem-toolbar-meta">
                  <span className="menuitem-meta-pill">
                    Store:{' '}
                    <strong>
                      {summaryLoadedFilters.locationName === 'ALL'
                        ? `ALL STORES (${storeTrend.length})`
                        : summaryLoadedFilters.locationName}
                    </strong>
                  </span>
                  <span className="menuitem-meta-pill">
                    Showing <strong>{filteredSummaryRows.length}</strong> of{' '}
                    <strong>{summaryRows.length}</strong> Item(s)
                  </span>
                  {formatDataSourceLabel(summaryLoadedFilters.dataSource) && (
                    <span className="menuitem-meta-pill">
                      Source: <strong>{formatDataSourceLabel(summaryLoadedFilters.dataSource)}</strong>
                    </span>
                  )}
                </div>

                <div className="menuitem-toolbar-actions">
                  {/* Hide Zero-Value Items Toggle */}
                  <button
                    type="button"
                    className={`btn btn-sm menuitem-toggle-zero-btn d-inline-flex align-items-center gap-2 ${
                      hideZeroItems ? 'active' : ''
                    }`}
                    onClick={() => setHideZeroItems((v) => !v)}
                  >
                    <EyeOff size={14} className="flex-shrink-0" />
                    <span>{hideZeroItems ? 'Zero Items Hidden' : 'Hide Zero Items'}</span>
                  </button>

                  {/* Major Group Dropdown */}
                  <select
                    className="form-select form-select-sm menuitem-toolbar-select"
                    value={selectedMajorGroup}
                    onChange={(e) => {
                      setSelectedMajorGroup(e.target.value);
                      setSelectedFamilyGroup('');
                    }}
                    aria-label="Filter by Major Group"
                  >
                    <option value="">All Major Groups ({majorGroups.length})</option>
                    {majorGroups.map((mg) => (
                      <option key={mg} value={mg}>
                        {mg}
                      </option>
                    ))}
                  </select>

                  {/* Family Group Dropdown */}
                  <select
                    className="form-select form-select-sm menuitem-toolbar-select"
                    value={selectedFamilyGroup}
                    onChange={(e) => setSelectedFamilyGroup(e.target.value)}
                    aria-label="Filter by Family Group"
                  >
                    <option value="">All Family Groups ({availableFamilyGroups.length})</option>
                    {availableFamilyGroups.map((fg) => (
                      <option key={fg} value={fg}>
                        {fg}
                      </option>
                    ))}
                  </select>

                  {/* Keyword Search */}
                  <div className="menuitem-search-box">
                    <Search size={14} className="menuitem-search-icon" />
                    <input
                      type="text"
                      className="form-control form-control-sm menuitem-search-input"
                      placeholder="Search item or group..."
                      value={summarySearch}
                      onChange={(e) => setSummarySearch(e.target.value)}
                    />
                    {summarySearch && (
                      <button
                        type="button"
                        className="menuitem-search-clear"
                        onClick={() => setSummarySearch('')}
                        title="Clear search"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {/* Export Buttons Group */}
                  <div className="d-inline-flex align-items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-excel btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemSummaryToExcel(
                          filteredSummaryRows,
                          dailyTrend,
                          summaryVisibleTotals,
                          summaryLoadedFilters,
                          selectedMajorGroup,
                          storeTrend,
                          hourlyData
                        )
                      }
                      disabled={filteredSummaryRows.length === 0}
                      title="Download Menu Item Summary Workbook (.xlsx)"
                    >
                      <FileSpreadsheet size={15} />
                      <span>Excel (.xlsx)</span>
                    </button>

                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-pdf btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemSummaryToPdf(
                          filteredSummaryRows,
                          summaryVisibleTotals,
                          summaryLoadedFilters,
                          selectedMajorGroup
                        )
                      }
                      disabled={filteredSummaryRows.length === 0}
                      title="Download Printable Summary PDF"
                    >
                      <FileText size={15} />
                      <span>PDF</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Detailed Summary Table Card */}
              <div className="menuitem-table-card">
                <div className="table-responsive rof-grid-scroll-container menuitem-pivot-scroll-container">
                  <table className="table align-middle mb-0 bom-data-table menuitem-summary-table">
                    <thead>
                      <tr>
                        <th style={{ width: '125px' }}>ITEM NUMBER</th>
                        <th>ITEM NAME</th>
                        <th style={{ width: '165px' }}>MAJOR GROUP</th>
                        <th style={{ width: '175px' }}>FAMILY GROUP</th>
                        <th className="text-end" style={{ width: '115px' }}>
                          QTY
                        </th>
                        <th className="text-end" style={{ width: '150px' }}>
                          AMT TOTAL (GROSS)
                        </th>
                        <th className="text-end" style={{ width: '140px' }}>
                          ITEM DISCOUNT
                        </th>
                        <th className="text-end" style={{ width: '150px' }}>
                          NET SALES
                        </th>
                        <th className="text-end" style={{ width: '105px' }}>
                          % SHARE
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSummaryRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="text-center py-5 menuitem-empty-state">
                            No Menu Item Summary records found for the selected filters.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {filteredSummaryRows.map((row, index) => {
                            const sharePct =
                              summaryVisibleTotals.netSales > 0
                                ? (row.netSales / summaryVisibleTotals.netSales) * 100
                                : 0;
                            return (
                              <tr
                                key={`${row.itemNumber}-${row.majorGroup}-${row.familyGroup}-${index}`}
                              >
                                <td className="menuitem-code-cell text-nowrap">
                                  <span className="menuitem-code-badge">{row.itemNumber}</span>
                                </td>
                                <td className="menuitem-name-cell">{row.itemName}</td>
                                <td>
                                  <span className="rof-mod-badge">{row.majorGroup}</span>
                                </td>
                                <td className="menuitem-secondary-cell">
                                  {row.familyGroup}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(row.qty) ? 'menuitem-cell-zero' : 'fw-semibold'
                                  }`}
                                >
                                  {formatQty(row.qty)}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(row.grossAmount) ? 'menuitem-cell-zero' : ''
                                  }`}
                                >
                                  ₱{formatMoney(row.grossAmount)}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(row.itemDiscount) ? 'menuitem-cell-zero' : ''
                                  }`}
                                >
                                  ₱{formatMoney(row.itemDiscount)}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(row.netSales)
                                      ? 'menuitem-cell-zero'
                                      : 'fw-bold bom-charcoal-text'
                                  }`}
                                >
                                  ₱{formatMoney(row.netSales)}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(sharePct)
                                      ? 'menuitem-cell-zero'
                                      : 'menuitem-secondary-cell fw-semibold'
                                  }`}
                                >
                                  {sharePct.toFixed(2)}%
                                </td>
                              </tr>
                            );
                          })}

                          {/* Sticky TOTAL Footer Row */}
                          <tr className="rof-total-row fw-bold">
                            <td className="bom-charcoal-text">TOTAL</td>
                            <td className="menuitem-footer-count">
                              {filteredSummaryRows.length} Item(s)
                            </td>
                            <td>{selectedMajorGroup || 'All Major Groups'}</td>
                            <td>{selectedFamilyGroup || 'All Family Groups'}</td>
                            <td className="num-cell bom-charcoal-text">
                              {formatQty(summaryVisibleTotals.qty)}
                            </td>
                            <td className="num-cell bom-charcoal-text">
                              ₱{formatMoney(summaryVisibleTotals.grossAmount)}
                            </td>
                            <td className="num-cell bom-charcoal-text">
                              ₱{formatMoney(summaryVisibleTotals.itemDiscount)}
                            </td>
                            <td className="num-cell bom-charcoal-text">
                              ₱{formatMoney(summaryVisibleTotals.netSales)}
                            </td>
                            <td className="num-cell bom-charcoal-text">100.00%</td>
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            !summaryLoading && (
              <div className="system-sales-placeholder mt-2">
                <Layers3 size={36} className="mb-2 bom-charcoal-text" />
                <h5 className="fw-bold bom-main-heading">
                  Ready to Generate Menu Item Summary &amp; Graphical Report
                </h5>
                <p className="menuitem-placeholder-copy">
                  Select a store location and business date range above, then click{' '}
                  <strong>Generate Summary</strong> to view KPI metrics, Daily/Monthly Sales Trend charts, Top 10 Best-Selling Items, Major Group category share, and the item summary table.
                </p>
              </div>
            )
          )}
        </>
      )}

      {/* ===================================================================
          TAB 3: MENU ITEM BY FOC (REVENUE CENTER = FOC, GROUPED BY LOCATION)
          =================================================================== */}
      {activeTab === 'foc' && (
        <>
          {focLoadedFilters ? (
            <div className="d-flex flex-column gap-3">
              {/* 4 Focused FOC Qty KPI Cards */}
              <div className="row g-3">
                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Total FOC Qty</span>
                      <Gift size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">{formatQty(focVisibleTotals.qty)}</div>
                    <div className="menuitem-kpi-subtext">
                      Across {focVisibleTotals.uniqueItemCount} unique menu item(s)
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Avg FOC Qty / Store</span>
                      <BarChart3 size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      {formatQty(
                        focGroupedByStore.length > 0
                          ? focVisibleTotals.qty / focGroupedByStore.length
                          : 0
                      )}
                    </div>
                    <div className="menuitem-kpi-subtext">
                      {filteredFocRows.length} FOC item line(s) recorded
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Active FOC Order Types</span>
                      <ShoppingBag size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">
                      {focVisibleTotals.activeOrderTypeCount} / {FOC_MARKETING_ORDER_TYPES.length}
                    </div>
                    <div
                      className="menuitem-kpi-subtext text-truncate"
                      title={focVisibleTotals.topOrderType || 'None'}
                    >
                      {focVisibleTotals.topOrderType
                        ? `Top: ${focVisibleTotals.topOrderType} (${formatQty(
                            focVisibleTotals.topOrderTypeQty
                          )} qty)`
                        : 'No FOC orders recorded'}
                    </div>
                  </div>
                </div>

                <div className="col-6 col-xl-3">
                  <div className="menuitem-kpi-card h-100">
                    <div className="d-flex align-items-center justify-content-between">
                      <span className="menuitem-kpi-label">Participating Stores</span>
                      <StoreIcon size={16} className="menuitem-kpi-icon" />
                    </div>
                    <div className="menuitem-kpi-value">{focGroupedByStore.length}</div>
                    <div className="menuitem-kpi-subtext">Revenue Center: FOC WASTE</div>
                  </div>
                </div>
              </div>

              {/* FOC Filter & Export Toolbar */}
              <div className="menuitem-toolbar-bar">
                <div className="menuitem-toolbar-meta">
                  <span className="menuitem-meta-pill">
                    Store:{' '}
                    <strong>
                      {focLoadedFilters.locationName === 'ALL'
                        ? `ALL STORES (${focGroupedByStore.length})`
                        : focLoadedFilters.locationName}
                    </strong>
                  </span>
                  <span className="menuitem-meta-pill">
                    Period: <strong>{focLoadedFilters.dateFrom}</strong> to{' '}
                    <strong>{focLoadedFilters.dateTo}</strong>
                  </span>
                  <span className="menuitem-meta-pill">
                    Revenue Center: <strong>FOC WASTE</strong>
                  </span>
                  {formatDataSourceLabel(focLoadedFilters.dataSource) && (
                    <span className="menuitem-meta-pill">
                      Source: <strong>{formatDataSourceLabel(focLoadedFilters.dataSource)}</strong>
                    </span>
                  )}
                </div>

                <div className="menuitem-toolbar-actions">
                  {/* Multi-Select Order Type Filter */}
                  <SalesTypeMultiSelect
                    salesTypes={FOC_MARKETING_ORDER_TYPES}
                    value={selectedFocOrderTypes}
                    onChange={setSelectedFocOrderTypes}
                    allLabel="All FOC Order Types"
                    pluralLabel="Order Types"
                    ariaLabel="Filter by FOC Order Type"
                  />

                  {/* Location Sub-Filter when ALL STORES has multiple locations */}
                  {availableFocLocations.length > 1 && (
                    <select
                      className="form-select form-select-sm menuitem-toolbar-select"
                      value={selectedFocStoreFilter}
                      onChange={(e) => setSelectedFocStoreFilter(e.target.value)}
                      aria-label="Filter FOC results by Location"
                    >
                      <option value="">
                        All Locations ({availableFocLocations.length})
                      </option>
                      {availableFocLocations.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* Instant Keyword Search */}
                  <div className="menuitem-search-box">
                    <Search size={14} className="menuitem-search-icon" />
                    <input
                      type="text"
                      className="form-control form-control-sm menuitem-search-input"
                      placeholder="Search store, order type, or item..."
                      value={focSearch}
                      onChange={(e) => setFocSearch(e.target.value)}
                    />
                    {focSearch && (
                      <button
                        type="button"
                        className="menuitem-search-clear"
                        onClick={() => setFocSearch('')}
                        title="Clear search"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {/* Export Buttons */}
                  <div className="d-inline-flex align-items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-excel btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemFocToExcel(
                          filteredFocRows,
                          focVisibleTotals,
                          focLoadedFilters,
                          focOrderTypeExportLabel
                        )
                      }
                      disabled={filteredFocRows.length === 0}
                      title="Download FOC Report Excel Workbook (.xlsx)"
                    >
                      <FileSpreadsheet size={15} />
                      <span>Excel (.xlsx)</span>
                    </button>

                    <button
                      type="button"
                      className="btn rof-export-btn rof-export-btn-pdf btn-sm d-inline-flex align-items-center gap-2 px-3 fw-semibold"
                      onClick={() =>
                        exportMenuItemFocToPdf(
                          focGroupedByStore,
                          focVisibleTotals,
                          focLoadedFilters,
                          focOrderTypeExportLabel
                        )
                      }
                      disabled={filteredFocRows.length === 0}
                      title="Download Printable FOC Report PDF"
                    >
                      <FileText size={15} />
                      <span>PDF</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Grouped-by-Location FOC Table Card */}
              <div className="menuitem-table-card">
                <div className="table-responsive rof-grid-scroll-container menuitem-pivot-scroll-container">
                  <table className="table align-middle mb-0 bom-data-table menuitem-summary-table">
                    <thead>
                      <tr>
                        <th style={{ width: '230px' }}>ORDER TYPE</th>
                        <th style={{ width: '140px' }}>ITEM NUMBER</th>
                        <th>ITEM NAME</th>
                        <th className="text-end" style={{ width: '140px' }}>
                          QTY
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {focGroupedByStore.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="text-center py-5 menuitem-empty-state">
                            No Marketing FOC items found for the selected store, date range, and order type filter.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {focGroupedByStore.map((group) => (
                            <FocLocationGroupRows
                              key={group.locationName}
                              locationName={group.locationName}
                              rows={group.rows}
                              subtotal={group.subtotal}
                            />
                          ))}

                          {/* Sticky GRAND TOTAL Footer Row */}
                          <tr className="rof-total-row fw-bold">
                            <td className="bom-charcoal-text">GRAND TOTAL</td>
                            <td className="menuitem-footer-count">
                              {focGroupedByStore.length} Store(s)
                            </td>
                            <td className="menuitem-footer-count">
                              {filteredFocRows.length} Item Row(s)
                            </td>
                            <td className="num-cell bom-charcoal-text">
                              {formatQty(focVisibleTotals.qty)}
                            </td>
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            !focLoading && (
              <div className="system-sales-placeholder mt-2">
                <Gift size={36} className="mb-2 bom-charcoal-text" />
                <h5 className="fw-bold bom-main-heading">
                  Ready to Generate Menu Item by FOC (Marketing)
                </h5>
                <p className="menuitem-placeholder-copy">
                  Select a store location (or <strong>ALL STORES</strong>) and business date range above, then click{' '}
                  <strong>Generate FOC</strong> to view all items under Revenue Center <strong>FOC WASTE</strong> for{' '}
                  <strong>FOC Mktg Photoshoot</strong>, <strong>FOC Mktg Sampling</strong>,{' '}
                  <strong>FOC Mktg Package</strong>, and <strong>FOC Mktg Promotion</strong> grouped by store location.
                </p>
              </div>
            )
          )}
        </>
      )}
    </div>
  );
}

function SubHeaderCells({
  prefix,
  isTotalGroup = false,
}: {
  prefix: string;
  isTotalGroup?: boolean;
}) {
  const cls = isTotalGroup
    ? 'text-end menuitem-subcol-header menuitem-subcol-total'
    : 'text-end menuitem-subcol-header';
  return (
    <>
      <th key={`${prefix}-qty`} className={`${cls} menuitem-group-start`}>
        QTY
      </th>
      <th key={`${prefix}-gross`} className={cls}>
        AMT TOTAL
      </th>
      <th key={`${prefix}-disc`} className={cls}>
        DISCOUNT
      </th>
      <th key={`${prefix}-net`} className={cls}>
        NET SALES
      </th>
    </>
  );
}

function MetricCells({
  metrics,
  isRowTotal = false,
  isFooterTotal = false,
}: {
  metrics?: MenuItemMetrics;
  isRowTotal?: boolean;
  isFooterTotal?: boolean;
}) {
  const m = metrics ?? emptyMetrics;
  const zeroQty = isZeroValue(m.qty);
  const zeroGross = isZeroValue(m.grossAmount);
  const zeroDisc = isZeroValue(m.itemDiscount);
  const zeroNet = isZeroValue(m.netSales);

  const cellClass = (isZero: boolean, emphasize = false) =>
    [
      'num-cell',
      isRowTotal ? 'menuitem-row-total-cell' : '',
      isFooterTotal
        ? isZero
          ? 'menuitem-cell-zero'
          : 'bom-charcoal-text fw-bold'
        : isZero
        ? 'menuitem-cell-zero'
        : emphasize
        ? 'menuitem-cell-active-net'
        : 'menuitem-cell-active',
    ]
      .filter(Boolean)
      .join(' ');

  return (
    <>
      <td className={`${cellClass(zeroQty)} menuitem-group-start`}>
        {formatQty(m.qty)}
      </td>
      <td className={cellClass(zeroGross)}>
        ₱{formatMoney(m.grossAmount)}
      </td>
      <td className={cellClass(zeroDisc)}>
        ₱{formatMoney(m.itemDiscount)}
      </td>
      <td className={cellClass(zeroNet, true)}>
        ₱{formatMoney(m.netSales)}
      </td>
    </>
  );
}


function FocLocationGroupRows({
  locationName,
  rows,
  subtotal,
}: {
  locationName: string;
  rows: MenuItemFocRow[];
  subtotal: MenuItemMetrics;
}) {
  return (
    <>
      <tr className="menuitem-foc-store-group-row">
        <td colSpan={4}>
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div className="d-flex align-items-center gap-2">
              <StoreIcon size={14} className="bom-charcoal-text" />
              <span className="fw-bold bom-charcoal-text">{locationName}</span>
              <span className="menuitem-meta-pill py-0 px-2">{rows.length} item row(s)</span>
            </div>
            <div className="small menuitem-secondary-cell fw-semibold">
              Subtotal Qty: <strong>{formatQty(subtotal.qty)}</strong>
            </div>
          </div>
        </td>
      </tr>

      {rows.map((row, idx) => (
        <tr key={`${locationName}-${row.orderTypeName}-${row.itemNumber}-${idx}`}>
          <td>
            <span className="rof-mod-badge">{row.orderTypeName}</span>
          </td>
          <td className="menuitem-code-cell text-nowrap">
            <span className="menuitem-code-badge">{row.itemNumber}</span>
          </td>
          <td className="menuitem-name-cell fw-semibold">{row.itemName}</td>
          <td
            className={`num-cell ${
              isZeroValue(row.qty) ? 'menuitem-cell-zero' : 'fw-bold bom-charcoal-text'
            }`}
          >
            {formatQty(row.qty)}
          </td>
        </tr>
      ))}

      <tr className="menuitem-foc-subtotal-row fw-semibold">
        <td colSpan={3} className="text-end small bom-charcoal-text">
          {locationName} Subtotal ({rows.length} item row(s))
        </td>
        <td className="num-cell bom-charcoal-text">{formatQty(subtotal.qty)}</td>
      </tr>
    </>
  );
}

function SalesTypeMultiSelect({
  salesTypes,
  value,
  onChange,
  disabled = false,
  allLabel = 'All Sales Types',
  pluralLabel = 'Sales Types',
  ariaLabel = 'Filter by Sales Type',
}: {
  salesTypes: string[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  allLabel?: string;
  pluralLabel?: string;
  ariaLabel?: string;
}) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const selectedSet = useMemo(() => new Set(value), [value]);
  const validSelected = useMemo(
    () => salesTypes.filter((st) => selectedSet.has(st)),
    [salesTypes, selectedSet]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  const toggleSalesType = (st: string) => {
    if (selectedSet.has(st)) {
      onChange(validSelected.filter((item) => item !== st));
    } else {
      const nextSet = new Set([...validSelected, st]);
      // If all items are checked, treat as All ([])
      if (nextSet.size === salesTypes.length) {
        onChange([]);
      } else {
        onChange(salesTypes.filter((item) => nextSet.has(item)));
      }
    }
  };

  const handleClear = () => {
    onChange([]);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  const summaryLabel =
    validSelected.length === 0
      ? `${allLabel} (${salesTypes.length})`
      : validSelected.length === 1
      ? validSelected[0]
      : `${validSelected.length} ${pluralLabel}`;

  return (
    <div
      className="promo-multiselect menuitem-salestype-multiselect"
      ref={wrapperRef}
      onKeyDown={handleKeyDown}
    >
      <div className="promo-multiselect-trigger-wrap">
        <button
          type="button"
          role="combobox"
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          disabled={disabled}
          className={`form-select form-select-sm menuitem-toolbar-select promo-multiselect-trigger ${
            validSelected.length > 0 ? 'has-selection' : ''
          }`}
          onClick={() => !disabled && setIsOpen((prev) => !prev)}
          title={
            validSelected.length > 0
              ? `Selected: ${validSelected.join(', ')}`
              : `${allLabel} (${salesTypes.length})`
          }
        >
          <span className="promo-multiselect-summary text-truncate">{summaryLabel}</span>
          <span className="promo-multiselect-indicators">
            {validSelected.length > 1 && (
              <span className="promo-multiselect-count-badge">{validSelected.length}</span>
            )}
            <ChevronDown
              size={13}
              className={`promo-multiselect-chevron ${isOpen ? 'is-open' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {validSelected.length > 0 && !disabled && (
          <button
            type="button"
            className="promo-multiselect-inline-clear"
            onClick={(e) => {
              e.stopPropagation();
              handleClear();
            }}
            title={`Reset to ${allLabel}`}
            aria-label={`Clear ${pluralLabel} filter`}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="promo-multiselect-dropdown menuitem-salestype-dropdown">
          <div className="promo-multiselect-actions">
            <button
              type="button"
              className={`promo-multiselect-action-btn ${
                validSelected.length === 0 ? 'is-active' : ''
              }`}
              onClick={handleClear}
            >
              {allLabel}
            </button>
            {validSelected.length > 0 && (
              <button
                type="button"
                className="promo-multiselect-action-btn text-danger ms-auto"
                onClick={handleClear}
              >
                Clear ({validSelected.length})
              </button>
            )}
          </div>

          <ul className="promo-multiselect-list" role="listbox" aria-multiselectable="true">
            <li
              role="option"
              aria-selected={validSelected.length === 0}
              className={`promo-multiselect-option promo-multiselect-all-opt ${
                validSelected.length === 0 ? 'selected' : ''
              }`}
              onClick={handleClear}
            >
              <span
                className={`promo-multiselect-checkbox ${
                  validSelected.length === 0 ? 'checked' : ''
                }`}
              >
                {validSelected.length === 0 && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="store-search-option-label fw-semibold">
                {allLabel} ({salesTypes.length})
              </span>
            </li>

            {salesTypes.map((st) => {
              const isSelected = selectedSet.has(st);
              return (
                <li
                  key={st}
                  role="option"
                  aria-selected={isSelected}
                  className={`promo-multiselect-option ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleSalesType(st)}
                >
                  <span className={`promo-multiselect-checkbox ${isSelected ? 'checked' : ''}`}>
                    {isSelected && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="store-search-option-label">{st}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}


function MenuItemHourlyTrendCard({
  data,
  loading,
  error,
  loadedFilters,
  selectedMajorGroup,
  metric,
  onChangeMetric,
  rangeMode,
  onChangeRangeMode,
  onRetry,
}: {
  data: MenuItemHourlyResponse | null;
  loading: boolean;
  error: string | null;
  loadedFilters: MenuItemFilterMeta;
  selectedMajorGroup: string;
  metric: ChartMetricMode;
  onChangeMetric: (metric: ChartMetricMode) => void;
  rangeMode: HourlyRangeMode;
  onChangeRangeMode: (mode: HourlyRangeMode) => void;
  onRetry: () => void;
}) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [selectedCategoryCode, setSelectedCategoryCode] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'chart' | 'matrix'>('chart');

  const categories = useMemo(() => data?.categories ?? [], [data]);

  const activeCategoryObj = useMemo(
    () =>
      selectedCategoryCode !== 'ALL'
        ? categories.find((c) => c.categoryCode === selectedCategoryCode) ?? null
        : null,
    [categories, selectedCategoryCode]
  );

  // Reset selected category if a new dataset no longer contains it
  useEffect(() => {
    if (
      selectedCategoryCode !== 'ALL' &&
      categories.length > 0 &&
      !categories.some((c) => c.categoryCode === selectedCategoryCode)
    ) {
      setSelectedCategoryCode('ALL');
    }
  }, [categories, selectedCategoryCode]);

  const activeBuckets = useMemo<MenuItemHourlyBucket[]>(() => {
    if (!data || !data.supported) return [];
    if (activeCategoryObj) {
      return activeCategoryObj.hourly;
    }
    if (selectedMajorGroup && data.byMajorGroup?.[selectedMajorGroup]) {
      return data.byMajorGroup[selectedMajorGroup];
    }
    return data.hourly;
  }, [data, activeCategoryObj, selectedMajorGroup]);

  const getBucketVal = (b: MenuItemHourlyBucket) =>
    metric === 'netSales' ? b.netSales : b.qty;

  const displayedBuckets = useMemo(() => {
    if (activeBuckets.length === 0) return [];
    if (rangeMode === 'full24') return activeBuckets;

    let minHr = 23;
    let maxHr = 0;
    let hasAny = false;
    for (const b of activeBuckets) {
      if (b.netSales > 0 || b.qty > 0) {
        hasAny = true;
        if (b.hour < minHr) minHr = b.hour;
        if (b.hour > maxHr) maxHr = b.hour;
      }
    }

    if (!hasAny) {
      return activeBuckets.filter((b) => b.hour >= 8 && b.hour <= 21);
    }

    const paddedStart = Math.max(0, minHr - 1);
    const paddedEnd = Math.min(23, maxHr + 1);
    return activeBuckets.filter((b) => b.hour >= paddedStart && b.hour <= paddedEnd);
  }, [activeBuckets, rangeMode]);

  // Active hours for the Hour × Category Matrix (derived from combined hourly data)
  const matrixHours = useMemo(() => {
    const allHours = data?.hourly ?? [];
    if (allHours.length === 0) return [];
    if (rangeMode === 'full24') return allHours.map((b) => b.hour);

    let minHr = 23;
    let maxHr = 0;
    let hasAny = false;
    for (const b of allHours) {
      if (b.netSales > 0 || b.qty > 0) {
        hasAny = true;
        if (b.hour < minHr) minHr = b.hour;
        if (b.hour > maxHr) maxHr = b.hour;
      }
    }
    if (!hasAny) return Array.from({ length: 14 }, (_, idx) => idx + 8);
    const start = Math.max(0, minHr);
    const end = Math.min(23, maxHr);
    return Array.from({ length: end - start + 1 }, (_, idx) => start + idx);
  }, [data, rangeMode]);

  const hourlyStats = useMemo(() => {
    if (activeBuckets.length === 0) {
      return {
        totalVal: 0,
        activeHoursCount: 0,
        peakHour: null as number | null,
        peakVal: 0,
        peakSharePct: 0,
        rushStartHour: null as number | null,
        rushVal: 0,
        rushSharePct: 0,
        axisMax: 100,
        ticks: [100, 75, 50, 25, 0],
      };
    }

    let totalVal = 0;
    let activeHoursCount = 0;
    let peakHour: number | null = null;
    let peakVal = 0;

    for (const b of activeBuckets) {
      const val = getBucketVal(b);
      totalVal += val;
      if (val > 0) activeHoursCount += 1;
      if (val > peakVal) {
        peakVal = val;
        peakHour = b.hour;
      }
    }

    let rushStartHour: number | null = null;
    let rushVal = 0;
    for (let h = 0; h <= 21; h += 1) {
      const b0 = activeBuckets[h];
      const b1 = activeBuckets[h + 1];
      const b2 = activeBuckets[h + 2];
      if (!b0 || !b1 || !b2) continue;
      const sum3 = getBucketVal(b0) + getBucketVal(b1) + getBucketVal(b2);
      if (sum3 > rushVal) {
        rushVal = sum3;
        rushStartHour = h;
      }
    }

    const { axisMax, ticks } = computeNiceAxisScale(peakVal);

    return {
      totalVal,
      activeHoursCount,
      peakHour,
      peakVal,
      peakSharePct: totalVal > 0 ? (peakVal / totalVal) * 100 : 0,
      rushStartHour,
      rushVal,
      rushSharePct: totalVal > 0 ? (rushVal / totalVal) * 100 : 0,
      axisMax,
      ticks,
    };
  }, [activeBuckets, metric]);

  const rushWindowLabel =
    hourlyStats.rushStartHour !== null
      ? `${formatHourRange(hourlyStats.rushStartHour).split(' – ')[0]} – ${
          formatHourRange(hourlyStats.rushStartHour + 2).split(' – ')[1]
        }`
      : '—';

  const formatMetricVal = (val: number) =>
    metric === 'netSales' ? `₱${formatMoney(val)}` : `${formatQty(val)} pcs`;

  const totalMetricAllCategories = useMemo(() => {
    return categories.reduce(
      (sum, cat) => sum + (metric === 'netSales' ? cat.totalNetSales : cat.totalQty),
      0
    );
  }, [categories, metric]);

  return (
    <div className="menuitem-flat-panel p-3 p-md-4 promo-hourly-card">
      <div className="d-flex flex-column flex-xl-row align-items-xl-center justify-content-between gap-3 pb-3 mb-3 border-bottom">
        <div>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <Clock size={18} className="bom-charcoal-text" />
            <h3 className="h6 fw-bold mb-0 bom-main-heading">
              Hourly Sold Trend &amp; Performance
            </h3>
            <span className="menuitem-meta-pill">
              {loadedFilters.locationName === 'ALL'
                ? 'ALL STORES (Consolidated)'
                : loadedFilters.locationName}
            </span>
            {activeCategoryObj ? (
              <span className="menuitem-meta-pill">
                Category: <strong>{activeCategoryObj.categoryName}</strong>
              </span>
            ) : (
              selectedMajorGroup && (
                <span className="menuitem-meta-pill">
                  Major Group: <strong>{selectedMajorGroup}</strong>
                </span>
              )
            )}
            {formatDataSourceLabel(data?.dataSource) && (
              <span className="menuitem-meta-pill">
                {formatDataSourceLabel(data?.dataSource)}
              </span>
            )}
          </div>
          <p className="menuitem-chart-subtext mb-0 mt-1">
            Intraday menu item sales (Sold ₱) and quantity velocity by transaction hour (
            <code>TRANSDATETIME</code>), broken down by Sales Target categories.
          </p>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          {/* Chart vs Hour × Category Matrix Switch */}
          {categories.length > 0 && (
            <div className="btn-group btn-group-sm" role="group" aria-label="Hourly View Mode">
              <button
                type="button"
                className={`btn ${
                  viewMode === 'chart' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
                }`}
                onClick={() => setViewMode('chart')}
              >
                Hourly Chart
              </button>
              <button
                type="button"
                className={`btn ${
                  viewMode === 'matrix' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
                }`}
                onClick={() => setViewMode('matrix')}
              >
                Hour × Category
              </button>
            </div>
          )}

          <div className="btn-group btn-group-sm" role="group" aria-label="Hourly Range">
            <button
              type="button"
              className={`btn ${
                rangeMode === 'active' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
              }`}
              onClick={() => onChangeRangeMode('active')}
            >
              Active Hours
            </button>
            <button
              type="button"
              className={`btn ${
                rangeMode === 'full24' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
              }`}
              onClick={() => onChangeRangeMode('full24')}
            >
              Full 24h
            </button>
          </div>

          <div className="btn-group btn-group-sm" role="group" aria-label="Hourly Metric">
            <button
              type="button"
              className={`btn ${
                metric === 'netSales' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
              }`}
              onClick={() => onChangeMetric('netSales')}
            >
              Sold / Net Sales (₱)
            </button>
            <button
              type="button"
              className={`btn ${
                metric === 'qty' ? 'menuitem-seg-btn-active' : 'menuitem-seg-btn'
              }`}
              onClick={() => onChangeMetric('qty')}
            >
              Qty Sold
            </button>
          </div>
        </div>
      </div>

      {loading && (
        <div className="text-center py-4 text-secondary">
          <span className="spinner-border spinner-border-sm text-primary me-2" role="status" />
          Loading hourly menu item sales velocity...
        </div>
      )}

      {!loading && error && (
        <div className="alert alert-danger py-2 px-3 small mb-0 d-flex align-items-center justify-content-between gap-2 rounded-3">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {!loading && !error && data && !data.supported && (
        <div className="alert alert-secondary py-2 px-3 small mb-0 rounded-3">
          {data.reason || 'Hourly breakdown requires TRANSDATETIME data in dbo.dts_details.'}
        </div>
      )}

      {!loading && !error && data && data.supported && (
        <>
          {/* Sales Target Category Filter Pill Strip (DONUT, J.CLUB, J.POPS, BEVERAGE, J.COOL, PASTRY PASTA, FOOD, BREWBOX) */}
          {categories.length > 0 && (
            <div
              className="promo-hourly-pill-strip mb-3"
              role="tablist"
              aria-label="Filter Hourly Trend by Sales Target Category"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedCategoryCode === 'ALL'}
                className={`promo-hourly-pill ${selectedCategoryCode === 'ALL' ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedCategoryCode('ALL');
                  if (viewMode === 'matrix') setViewMode('chart');
                }}
              >
                All Categories
              </button>
              {categories.map((cat) => {
                const catVal = metric === 'netSales' ? cat.totalNetSales : cat.totalQty;
                const catShare =
                  totalMetricAllCategories > 0 ? (catVal / totalMetricAllCategories) * 100 : 0;
                const isActive = selectedCategoryCode === cat.categoryCode;
                return (
                  <button
                    key={cat.categoryCode}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`promo-hourly-pill ${isActive ? 'is-active' : ''}`}
                    onClick={() => {
                      setSelectedCategoryCode((curr) =>
                        curr === cat.categoryCode ? 'ALL' : cat.categoryCode
                      );
                      setViewMode('chart');
                    }}
                    title={`${cat.categoryName}: ${formatMetricVal(catVal)} (${catShare.toFixed(1)}%)`}
                  >
                    <span>{cat.categoryName}</span>
                    <span className="promo-hourly-pill-code">{catShare.toFixed(1)}%</span>
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'chart' ? (
            <>
              <div className="promo-hourly-kpi-strip mb-3">
                <div className="promo-yoy-kpi-item">
                  <span className="promo-yoy-kpi-label">
                    Peak Hour {activeCategoryObj ? `(${activeCategoryObj.categoryName})` : ''}
                  </span>
                  <span className="promo-yoy-kpi-value">
                    {hourlyStats.peakHour !== null ? formatHourRange(hourlyStats.peakHour) : '—'}
                  </span>
                  <span className="promo-yoy-kpi-sub">{formatMetricVal(hourlyStats.peakVal)}</span>
                </div>

                <div className="promo-yoy-kpi-item">
                  <span className="promo-yoy-kpi-label">Peak Share of Day</span>
                  <span className="promo-yoy-kpi-value">{hourlyStats.peakSharePct.toFixed(1)}%</span>
                  <span className="promo-yoy-kpi-sub">
                    of {formatMetricVal(hourlyStats.totalVal)} total
                  </span>
                </div>

                <div className="promo-yoy-kpi-item">
                  <span className="promo-yoy-kpi-label">Top 3-Hour Rush Window</span>
                  <span className="promo-yoy-kpi-value">{rushWindowLabel}</span>
                  <span className="promo-yoy-kpi-sub">
                    {formatMetricVal(hourlyStats.rushVal)} ({hourlyStats.rushSharePct.toFixed(1)}% of
                    day)
                  </span>
                </div>

                <div className="promo-yoy-kpi-item">
                  <span className="promo-yoy-kpi-label">Active Selling Hours</span>
                  <span className="promo-yoy-kpi-value">
                    {hourlyStats.activeHoursCount} / 24 hrs
                  </span>
                  <span className="promo-yoy-kpi-sub">
                    Showing {displayedBuckets.length} hour slot(s)
                  </span>
                </div>
              </div>

              {hourlyStats.totalVal <= 0 ? (
                <div className="text-center py-4 text-secondary small">
                  No timestamped menu item sales recorded for{' '}
                  {activeCategoryObj ? activeCategoryObj.categoryName : 'the selected scope'}.
                </div>
              ) : (
                <div className="menuitem-chart-stage">
                  <div className="menuitem-chart-layout">
                    <div className="menuitem-yaxis-col" aria-hidden="true">
                      {hourlyStats.ticks.map((tickVal, idx) => (
                        <div key={idx} className="menuitem-yaxis-label">
                          {formatAxisTick(tickVal, metric)}
                        </div>
                      ))}
                    </div>

                    <div className="menuitem-trend-bars-scroll">
                      <div
                        className="menuitem-plot-canvas"
                        style={{
                          minWidth: `${Math.max(displayedBuckets.length * 44, 320)}px`,
                        }}
                      >
                        <div className="menuitem-gridlines-layer" aria-hidden="true">
                          {hourlyStats.ticks.map((_, idx) => (
                            <div
                              key={idx}
                              className={`menuitem-gridline-row ${
                                idx === hourlyStats.ticks.length - 1 ? 'baseline' : ''
                              }`}
                            />
                          ))}
                        </div>

                        <div className="menuitem-trend-bars-grid promo-hourly-bars">
                          {displayedBuckets.map((bucket, idx) => {
                            const val = getBucketVal(bucket);
                            const heightPct =
                              hourlyStats.axisMax > 0
                                ? Math.min(
                                    100,
                                    Math.max((val / hourlyStats.axisMax) * 100, val > 0 ? 4 : 0)
                                  )
                                : 0;
                            const sharePct =
                              hourlyStats.totalVal > 0 ? (val / hourlyStats.totalVal) * 100 : 0;
                            const isPeak =
                              hourlyStats.peakHour !== null && bucket.hour === hourlyStats.peakHour;
                            const isHovered = hoveredHour === bucket.hour;
                            const tooltipAlignClass =
                              idx <= 1
                                ? 'align-left'
                                : idx >= displayedBuckets.length - 2
                                ? 'align-right'
                                : 'align-center';

                            return (
                              <div
                                key={bucket.hour}
                                className={`menuitem-trend-bar-col promo-hourly-bar-col ${
                                  isPeak ? 'is-peak' : ''
                                } ${isHovered ? 'hovered' : ''}`}
                                tabIndex={0}
                                onMouseEnter={() => setHoveredHour(bucket.hour)}
                                onMouseLeave={() => setHoveredHour(null)}
                                onFocus={() => setHoveredHour(bucket.hour)}
                                onBlur={() => setHoveredHour(null)}
                              >
                                {isHovered && (
                                  <div
                                    className={`menuitem-bar-floating-tooltip ${tooltipAlignClass}`}
                                    role="tooltip"
                                  >
                                    <div className="menuitem-tooltip-header">
                                      <span>
                                        {formatHourRange(bucket.hour)}
                                        {activeCategoryObj ? ` • ${activeCategoryObj.categoryName}` : ''}
                                      </span>
                                      {isPeak && (
                                        <span className="menuitem-tooltip-peak-tag">PEAK</span>
                                      )}
                                    </div>
                                    <div className="menuitem-tooltip-row">
                                      <span>Qty Sold</span>
                                      <strong>{formatQty(bucket.qty)}</strong>
                                    </div>
                                    <div className="menuitem-tooltip-row">
                                      <span>Amt Total (Gross)</span>
                                      <strong>₱{formatMoney(bucket.grossAmount)}</strong>
                                    </div>
                                    <div className="menuitem-tooltip-row">
                                      <span>Discount</span>
                                      <strong>₱{formatMoney(bucket.itemDiscount)}</strong>
                                    </div>
                                    <div className="menuitem-tooltip-row">
                                      <span>Share of Day</span>
                                      <strong>{sharePct.toFixed(1)}%</strong>
                                    </div>
                                    <div className="menuitem-tooltip-row menuitem-tooltip-net">
                                      <span>Net Sales</span>
                                      <strong>₱{formatMoney(bucket.netSales)}</strong>
                                    </div>
                                  </div>
                                )}

                                <div className="menuitem-bar-plot-slot">
                                  <div
                                    className={`menuitem-trend-bar-fill ${
                                      isPeak ? 'promo-hourly-bar-peak' : 'promo-hourly-bar-normal'
                                    }`}
                                    style={{ height: `${heightPct}%` }}
                                  />
                                </div>

                                <div
                                  className={`menuitem-trend-bar-label ${isPeak ? 'fw-bold' : ''}`}
                                  title={formatHourRange(bucket.hour)}
                                >
                                  {formatHourShort(bucket.hour)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Compact Sales Target Category Breakdown Table (click any row to isolate on chart) */}
              {categories.length > 0 && (
                <div className="mt-3">
                  <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
                    <span className="menuitem-chart-subtext fw-semibold">
                      Sales Target Category Breakdown (click any category to filter the hourly chart)
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary py-0 px-2"
                      onClick={() => setViewMode('matrix')}
                    >
                      Open Hour × Category Table
                    </button>
                  </div>
                  <div className="promo-yoy-table-box">
                    <div className="table-responsive">
                      <table className="table align-middle mb-0 bom-data-table menuitem-summary-table promo-yoy-summary-table">
                        <thead>
                          <tr>
                            <th>CATEGORY</th>
                            <th className="text-center">PEAK HOUR</th>
                            <th className="text-end">QTY SOLD</th>
                            <th className="text-end">SOLD / NET SALES (₱)</th>
                            <th className="text-end" style={{ width: '175px' }}>
                              % SHARE
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {categories.map((cat) => {
                            const isSelected = selectedCategoryCode === cat.categoryCode;
                            const catVal = metric === 'netSales' ? cat.totalNetSales : cat.totalQty;
                            const sharePct =
                              totalMetricAllCategories > 0
                                ? (catVal / totalMetricAllCategories) * 100
                                : 0;
                            // Compute peak hour for the active metric
                            let catPeakHour: number | null = null;
                            let catPeakVal = 0;
                            for (const slot of cat.hourly) {
                              const v = getBucketVal(slot);
                              if (v > catPeakVal) {
                                catPeakVal = v;
                                catPeakHour = slot.hour;
                              }
                            }
                            return (
                              <tr
                                key={cat.categoryCode}
                                className={isSelected ? 'promo-yoy-latest-row' : ''}
                                style={{ cursor: 'pointer' }}
                                onClick={() =>
                                  setSelectedCategoryCode((curr) =>
                                    curr === cat.categoryCode ? 'ALL' : cat.categoryCode
                                  )
                                }
                              >
                                <td className="fw-bold bom-charcoal-text text-nowrap">
                                  {cat.categoryName}
                                  {isSelected && (
                                    <span className="promo-compare-leader-badge ms-2">ACTIVE</span>
                                  )}
                                </td>
                                <td className="text-center text-nowrap small">
                                  {catPeakHour !== null ? (
                                    <span className="menuitem-meta-pill py-0 px-2">
                                      {formatHourRange(catPeakHour)}
                                    </span>
                                  ) : (
                                    <span className="menuitem-cell-zero">—</span>
                                  )}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(cat.totalQty)
                                      ? 'menuitem-cell-zero'
                                      : 'fw-semibold'
                                  }`}
                                >
                                  {formatQty(cat.totalQty)}
                                </td>
                                <td
                                  className={`num-cell ${
                                    isZeroValue(cat.totalNetSales)
                                      ? 'menuitem-cell-zero'
                                      : 'fw-bold bom-charcoal-text'
                                  }`}
                                >
                                  ₱{formatMoney(cat.totalNetSales)}
                                </td>
                                <td className="num-cell">
                                  <div className="promo-inline-share-wrap">
                                    <span className="menuitem-secondary-cell fw-semibold">
                                      {sharePct.toFixed(1)}%
                                    </span>
                                    <div className="promo-inline-share-track" aria-hidden="true">
                                      <div
                                        className="promo-inline-share-fill"
                                        style={{
                                          width: `${Math.min(
                                            100,
                                            Math.max(sharePct, sharePct > 0 ? 3 : 0)
                                          )}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* HOUR × CATEGORY MATRIX VIEW */
            <div className="promo-yoy-table-box">
              <div className="table-responsive rof-grid-scroll-container">
                <table className="table align-middle mb-0 bom-data-table menuitem-summary-table promo-yoy-summary-table">
                  <thead>
                    <tr>
                      <th className="text-nowrap">HOUR</th>
                      {categories.map((cat) => (
                        <th key={cat.categoryCode} className="text-end text-nowrap">
                          {cat.categoryName}
                        </th>
                      ))}
                      <th className="text-end text-nowrap">
                        TOTAL {metric === 'netSales' ? '(₱)' : '(QTY)'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {matrixHours.map((hr) => {
                      const hourTotalSlot = data.hourly[hr];
                      const rowTotal = hourTotalSlot ? getBucketVal(hourTotalSlot) : 0;
                      const isPeakRow =
                        hourlyStats.peakHour !== null &&
                        selectedCategoryCode === 'ALL' &&
                        hr === hourlyStats.peakHour;
                      return (
                        <tr key={hr} className={isPeakRow ? 'promo-yoy-latest-row' : ''}>
                          <td className="fw-semibold bom-charcoal-text text-nowrap">
                            {formatHourRange(hr)}
                            {isPeakRow && (
                              <span className="promo-compare-leader-badge ms-1">PEAK</span>
                            )}
                          </td>
                          {categories.map((cat) => {
                            const slot = cat.hourly[hr];
                            const val = slot ? getBucketVal(slot) : 0;
                            return (
                              <td
                                key={cat.categoryCode}
                                className={`num-cell ${
                                  isZeroValue(val) ? 'menuitem-cell-zero' : ''
                                }`}
                              >
                                {metric === 'netSales' ? `₱${formatMoney(val)}` : formatQty(val)}
                              </td>
                            );
                          })}
                          <td className="num-cell fw-bold bom-charcoal-text">
                            {metric === 'netSales'
                              ? `₱${formatMoney(rowTotal)}`
                              : formatQty(rowTotal)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="rof-total-row fw-bold">
                      <td className="bom-charcoal-text">TOTAL</td>
                      {categories.map((cat) => {
                        const totalVal = metric === 'netSales' ? cat.totalNetSales : cat.totalQty;
                        return (
                          <td key={cat.categoryCode} className="num-cell bom-charcoal-text">
                            {metric === 'netSales'
                              ? `₱${formatMoney(totalVal)}`
                              : formatQty(totalVal)}
                          </td>
                        );
                      })}
                      <td className="num-cell bom-charcoal-text">
                        {metric === 'netSales'
                          ? `₱${formatMoney(totalMetricAllCategories)}`
                          : formatQty(totalMetricAllCategories)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
