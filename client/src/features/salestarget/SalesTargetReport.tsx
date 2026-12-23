import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Calendar,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Store as StoreIcon,
  Target,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import {
  StoreSearchSelect,
  type StoreSearchOption,
} from '../../components/common/StoreSearchSelect';
import {
  computeMonthMetrics,
  exportAnalyticsToExcel,
  exportWorksheetToExcel,
  type AnalyticsCategoryRow,
  type AnalyticsSummaryRow,
  type AnalyticsWeekdayWeekendRow,
  type CalendarHolidayItem,
  type CalendarMonthSummary,
  type CategoryMixTemplate,
  type CategorySuggestionRow,
  type EditableCategoryMix,
  type EditableMonthTarget,
  type EditableStoreQuarterTarget,
  type MonthlySuggestionRow,
  type TargetCategoryMapping,
  type TargetCategoryMaster,
} from './salesTargetExportUtils';

type SalesTargetTab = 'worksheet' | 'analytics' | 'settings';
type MixSourceMode = 'default' | 'historical' | `template:${number}`;
type SuggestionBasisOption = 'AUTO' | 'YOY_TREND' | 'BASIS_ADS';

const SALES_TARGET_SESSION_KEY = 'oracle-session-sales-target';

interface SalesTargetSavedSession {
  activeTab: SalesTargetTab;
  targetYear: number;
  targetQuarter: number;
  analyticsQuarter: number; // 0 = Yearly (Jan-Dec), 1..4 = Q1..Q4
  selectedStore: string;
  analyticsStore: string;
  analyticsMonthFilter: number;
  analyticsSalesMetric: 'net' | 'gross';
}

function loadSalesTargetSession(): Partial<SalesTargetSavedSession> {
  try {
    const raw = window.sessionStorage.getItem(SALES_TARGET_SESSION_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<SalesTargetSavedSession>;
  } catch {
    return {};
  }
}

function formatMoney(value: number): string {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatQty(value: number, decimals = 1): string {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function formatPct(decimalVal: number, decimals = 2): string {
  return `${(Number(decimalVal || 0) * 100).toFixed(decimals)}%`;
}

function getQuarterMonths(quarter: number): Array<{ month: number; name: string }> {
  switch (quarter) {
    case 0:
      return [
        { month: 1, name: 'January' },
        { month: 2, name: 'February' },
        { month: 3, name: 'March' },
        { month: 4, name: 'April' },
        { month: 5, name: 'May' },
        { month: 6, name: 'June' },
        { month: 7, name: 'July' },
        { month: 8, name: 'August' },
        { month: 9, name: 'September' },
        { month: 10, name: 'October' },
        { month: 11, name: 'November' },
        { month: 12, name: 'December' },
      ];
    case 1:
      return [
        { month: 1, name: 'January' },
        { month: 2, name: 'February' },
        { month: 3, name: 'March' },
      ];
    case 2:
      return [
        { month: 4, name: 'April' },
        { month: 5, name: 'May' },
        { month: 6, name: 'June' },
      ];
    case 3:
      return [
        { month: 7, name: 'July' },
        { month: 8, name: 'August' },
        { month: 9, name: 'September' },
      ];
    case 4:
    default:
      return [
        { month: 10, name: 'October' },
        { month: 11, name: 'November' },
        { month: 12, name: 'December' },
      ];
  }
}

export function SalesTargetReport() {
  const { token } = useAuth();
  const savedSession = useMemo(() => loadSalesTargetSession(), []);

  // Primary navigation tab
  const [activeTab, setActiveTab] = useState<SalesTargetTab>(
    () => savedSession.activeTab ?? 'worksheet'
  );

  // Master data state
  const [stores, setStores] = useState<StoreSearchOption[]>([]);
  const [categoryMaster, setCategoryMaster] = useState<TargetCategoryMaster[]>([]);
  const [categoryMappings, setCategoryMappings] = useState<TargetCategoryMapping[]>([]);
  const [mixTemplates, setMixTemplates] = useState<CategoryMixTemplate[]>([]);

  // Private Category % Mix Template editor state (Calendar & Defaults tab)
  const [editingTemplateId, setEditingTemplateId] = useState<number | null>(null);
  const [templateFormOpen, setTemplateFormOpen] = useState<boolean>(false);
  const [templateNameInput, setTemplateNameInput] = useState<string>('');
  const [templateItemsDraft, setTemplateItemsDraft] = useState<
    Array<{
      categoryCode: string;
      categoryName: string;
      unitPriceDivisor: number;
      weekdayMixPct: number;
      weekendHdMixPct: number;
    }>
  >([]);
  const [savingTemplate, setSavingTemplate] = useState<boolean>(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<number | null>(null);

  // Shared Quarter / Store Filter state
  const [targetYear, setTargetYear] = useState<number>(() => savedSession.targetYear ?? 2026);
  const [targetQuarter, setTargetQuarter] = useState<number>(
    () => savedSession.targetQuarter ?? 1
  );
  const [selectedStore, setSelectedStore] = useState<string>(
    () => savedSession.selectedStore ?? ''
  );

  // Suggestion Engine parameters
  const [yoyGrowthPctInput, setYoyGrowthPctInput] = useState<number>(5.0); // 5.0%
  const [avgPerCheckInput, setAvgPerCheckInput] = useState<number>(470.0); // Default 470
  const [basisOption, setBasisOption] = useState<SuggestionBasisOption>('AUTO');
  const [mixSourceMode, setMixSourceMode] = useState<MixSourceMode>('default');
  const [basisMonthDateInput, setBasisMonthDateInput] = useState<string>('');

  // Worksheet state
  const [worksheetTarget, setWorksheetTarget] = useState<EditableStoreQuarterTarget | null>(null);
  const [worksheetLoading, setWorksheetLoading] = useState<boolean>(false);
  const [savingTarget, setSavingTarget] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'info' | 'warning' | 'danger';
    message: string;
  } | null>(null);

  // Analytics state
  const [analyticsStore, setAnalyticsStore] = useState<string>(
    () => savedSession.analyticsStore ?? 'ALL'
  );
  const [analyticsQuarter, setAnalyticsQuarter] = useState<number>(
    () => savedSession.analyticsQuarter ?? savedSession.targetQuarter ?? 1
  ); // 0 = Yearly (Jan - Dec), 1..4 = Q1..Q4
  const [analyticsMonthFilter, setAnalyticsMonthFilter] = useState<number>(
    () => savedSession.analyticsMonthFilter ?? 0
  ); // 0 = All months in selected period
  const [analyticsSalesMetric, setAnalyticsSalesMetric] = useState<'net' | 'gross'>(
    () => savedSession.analyticsSalesMetric ?? 'net'
  );
  const [analyticsLoading, setAnalyticsLoading] = useState<boolean>(false);
  const [analyticsSummary, setAnalyticsSummary] = useState<AnalyticsSummaryRow[]>([]);
  const [analyticsWeekdayWeekend, setAnalyticsWeekdayWeekend] = useState<AnalyticsWeekdayWeekendRow[]>([]);
  const [analyticsCategories, setAnalyticsCategories] = useState<AnalyticsCategoryRow[]>([]);

  // Persist session state to sessionStorage
  useEffect(() => {
    try {
      const payload: SalesTargetSavedSession = {
        activeTab,
        targetYear,
        targetQuarter,
        analyticsQuarter,
        selectedStore,
        analyticsStore,
        analyticsMonthFilter,
        analyticsSalesMetric,
      };
      window.sessionStorage.setItem(SALES_TARGET_SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore sessionStorage quota errors
    }
  }, [
    activeTab,
    targetYear,
    targetQuarter,
    analyticsQuarter,
    selectedStore,
    analyticsStore,
    analyticsMonthFilter,
    analyticsSalesMetric,
  ]);

  // Calendar & Category Settings state
  const [calendarSummary, setCalendarSummary] = useState<CalendarMonthSummary[]>([]);
  const [holidays, setHolidays] = useState<CalendarHolidayItem[]>([]);
  const [calendarLoading, setCalendarLoading] = useState<boolean>(false);
  const [newHolidayDate, setNewHolidayDate] = useState<string>('');
  const [newHolidayName, setNewHolidayName] = useState<string>('');
  const [newHolidayType, setNewHolidayType] = useState<string>('REGULAR');
  const [newHolidayRemarks, setNewHolidayRemarks] = useState<string>('');
  const [savingCategories, setSavingCategories] = useState<boolean>(false);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }),
    [token]
  );

  // 1. Load Active Stores, Category Master & Private User Mix Templates on mount
  const fetchMixTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/reports/sales-target/mix-templates', { headers: authHeaders });
      if (res.ok) {
        const data = (await res.json()) as { templates?: CategoryMixTemplate[] };
        setMixTemplates(data.templates ?? []);
      }
    } catch (err) {
      console.error('Failed to load private category mix templates:', err);
    }
  }, [authHeaders]);

  const fetchInitialData = useCallback(async () => {
    try {
      const [storesRes, catsRes] = await Promise.all([
        fetch('/api/reports/sales-target/stores', { headers: authHeaders }),
        fetch('/api/reports/sales-target/categories', { headers: authHeaders }),
      ]);

      if (storesRes.ok) {
        const data = (await storesRes.json()) as { stores?: StoreSearchOption[] };
        const storeList = data.stores ?? [];
        setStores(storeList);
        if (storeList.length > 0 && !selectedStore) {
          setSelectedStore(storeList[0].LOCATIONNAME);
        }
      }

      if (catsRes.ok) {
        const data = (await catsRes.json()) as {
          categories?: TargetCategoryMaster[];
          mappings?: TargetCategoryMapping[];
        };
        setCategoryMaster(data.categories ?? []);
        setCategoryMappings(data.mappings ?? []);
      }

      await fetchMixTemplates();
    } catch (err) {
      console.error('Failed to load initial Sales Target metadata:', err);
    }
  }, [authHeaders, fetchMixTemplates, selectedStore]);

  useEffect(() => {
    void fetchInitialData();
  }, [fetchInitialData]);

  // Helper to build a default empty worksheet if no saved target exists yet
  const buildBlankWorksheet = useCallback(
    (
      locName: string,
      year: number,
      quarter: number,
      calMonths?: CalendarMonthSummary[]
    ): EditableStoreQuarterTarget => {
      const storeMeta = stores.find((s) => s.LOCATIONNAME === locName);
      const qMonths = getQuarterMonths(quarter);

      const defaultCats: EditableCategoryMix[] =
        categoryMaster.length > 0
          ? categoryMaster
              .filter((c) => c.IsActive)
              .map((c) => ({
                categoryCode: c.CategoryCode,
                categoryName: c.CategoryName,
                qtyUom: c.QtyUOM,
                sortOrder: c.SortOrder,
                unitPriceDivisor: Number(c.DefaultUnitPrice),
                weekdayMixPct: Number(c.DefaultMixPct),
                weekendHdMixPct: Number(c.DefaultMixPct),
              }))
          : [
              { categoryCode: 'DONUT', categoryName: 'DONUT', qtyUom: 'PCS', sortOrder: 1, unitPriceDivisor: 26, weekdayMixPct: 0.6, weekendHdMixPct: 0.6 },
              { categoryCode: 'JCLUB', categoryName: 'J.CLUB', qtyUom: 'PCS', sortOrder: 2, unitPriceDivisor: 45, weekdayMixPct: 0.02, weekendHdMixPct: 0.02 },
              { categoryCode: 'JPOPS', categoryName: 'J.POPS', qtyUom: 'BOXES', sortOrder: 3, unitPriceDivisor: 260, weekdayMixPct: 0.09, weekendHdMixPct: 0.09 },
              { categoryCode: 'BEVERAGE', categoryName: 'BEVERAGE', qtyUom: 'PCS', sortOrder: 4, unitPriceDivisor: 119, weekdayMixPct: 0.21, weekendHdMixPct: 0.21 },
              { categoryCode: 'JCOOL', categoryName: 'J.COOL', qtyUom: 'PCS', sortOrder: 5, unitPriceDivisor: 190, weekdayMixPct: 0.02, weekendHdMixPct: 0.02 },
              { categoryCode: 'PASTRY_PASTA', categoryName: 'PASTRY PASTA', qtyUom: 'PCS', sortOrder: 6, unitPriceDivisor: 150, weekdayMixPct: 0.06, weekendHdMixPct: 0.06 },
              { categoryCode: 'FOOD', categoryName: 'FOOD', qtyUom: 'PCS', sortOrder: 7, unitPriceDivisor: 340, weekdayMixPct: 0, weekendHdMixPct: 0 },
              { categoryCode: 'BREWBOX', categoryName: 'BREWBOX', qtyUom: 'BOXES', sortOrder: 8, unitPriceDivisor: 650, weekdayMixPct: 0, weekendHdMixPct: 0 },
              { categoryCode: 'MERCHANDISE', categoryName: 'MERCHANDISE', qtyUom: 'PCS', sortOrder: 9, unitPriceDivisor: 340, weekdayMixPct: 0, weekendHdMixPct: 0 },
            ];

      const months: EditableMonthTarget[] = qMonths.map((qm) => {
        const cal = calMonths?.find((c) => Number(c.TargetMonth) === qm.month);
        const totalDays = cal ? Number(cal.TotalDays) : 30;
        const weekdayDays = cal ? Number(cal.WeekdayDays) : 21;
        const weekendHdDays = cal ? Number(cal.WeekendHdDays) : 9;

        return {
          targetMonth: qm.month,
          monthName: qm.name,
          targetNetSales: 0,
          suggestedNetSales: 0,
          suggestedTargetYoY: 0,
          suggestedTargetBasisAds: 0,
          lastYearNetSales: 0,
          basisMonthAds: 0,
          seasonalAdjPct: 0,
          lessHalfDays: 0,
          totalOperatingDays: totalDays,
          weekdayDays,
          weekendHdDays,
          holidayRemarks: cal?.HolidayRemarks ?? '',
          weekdaySalesPct: 0.5,
          weekendHdSalesPct: 0.5,
          avgPerCheckWeekday: avgPerCheckInput,
          avgPerCheckWeekendHd: avgPerCheckInput,
          historicalAvgPerCheck: avgPerCheckInput,
          categories: defaultCats.map((c) => ({ ...c })),
        };
      });

      return {
        targetYear: year,
        targetQuarter: quarter,
        locationId: storeMeta?.LOCATIONID ?? null,
        locationName: locName,
        orgLocationRef: storeMeta?.ORGLOCATIONREF ?? null,
        suggestionBasis: 'YOY_TREND',
        basisMonthDate: basisMonthDateInput || null,
        yoyGrowthTargetPct: yoyGrowthPctInput / 100,
        avgPerCheckDefault: avgPerCheckInput,
        status: 'DRAFT',
        remarks: '',
        months,
      };
    },
    [avgPerCheckInput, basisMonthDateInput, categoryMaster, stores, yoyGrowthPctInput]
  );

  // 2. Load Saved Target OR Suggest Target for Selected Store + Year + Quarter
  const loadSavedOrSuggest = useCallback(
    async (mode: 'load-or-suggest' | 'force-suggest') => {
      if (!selectedStore) return;
      setWorksheetLoading(true);
      setStatusBanner(null);

      try {
        // First check if a saved target already exists when mode === 'load-or-suggest'
        if (mode === 'load-or-suggest') {
          const savedRes = await fetch(
            `/api/reports/sales-target?year=${targetYear}&quarter=${targetQuarter}&locationName=${encodeURIComponent(selectedStore)}`,
            { headers: authHeaders }
          );
          if (savedRes.ok) {
            const savedData = await savedRes.json();
            const existing = savedData.targets?.[0];
            if (existing && Array.isArray(existing.months) && existing.months.length > 0) {
              const mappedMonths: EditableMonthTarget[] = existing.months.map((m: Record<string, unknown>) => ({
                targetMonth: Number(m.targetMonth),
                monthName: String(m.monthName),
                targetNetSales: Number(m.targetNetSales ?? 0),
                suggestedNetSales: Number(m.suggestedNetSales ?? m.targetNetSales ?? 0),
                suggestedTargetYoY: Number(m.lastYearNetSales ?? 0) * (1 + Number(existing.yoyGrowthTargetPct ?? 0.05)),
                suggestedTargetBasisAds: Number(m.basisMonthAds ?? 0) * Number(m.totalOperatingDays ?? 30),
                lastYearNetSales: Number(m.lastYearNetSales ?? 0),
                basisMonthAds: Number(m.basisMonthAds ?? 0),
                seasonalAdjPct: Number(m.seasonalAdjPct ?? 0),
                lessHalfDays: Number(m.lessHalfDays ?? 0),
                totalOperatingDays: Number(m.totalOperatingDays ?? 30),
                weekdayDays: Number(m.weekdayDays ?? 21),
                weekendHdDays: Number(m.weekendHdDays ?? 9),
                holidayRemarks: '',
                weekdaySalesPct: Number(m.weekdaySalesPct ?? 0.5),
                weekendHdSalesPct: Number(m.weekendHdSalesPct ?? 0.5),
                avgPerCheckWeekday: Number(m.avgPerCheckWeekday ?? 470),
                avgPerCheckWeekendHd: Number(m.avgPerCheckWeekendHd ?? 470),
                historicalAvgPerCheck: Number(m.avgPerCheckWeekday ?? 470),
                categories: (() => {
                  const savedCats: EditableCategoryMix[] = Array.isArray(m.categories)
                    ? m.categories.map((c: Record<string, unknown>) => ({
                        categoryCode: String(c.categoryCode),
                        categoryName: String(c.categoryName),
                        qtyUom: String(c.qtyUom ?? 'PCS'),
                        sortOrder: Number(c.sortOrder ?? 1),
                        unitPriceDivisor: Number(c.unitPriceDivisor ?? 26),
                        weekdayMixPct: Number(c.weekdayMixPct ?? 0),
                        weekendHdMixPct: Number(c.weekendHdMixPct ?? 0),
                      }))
                    : [];
                  const existingCodes = new Set(savedCats.map((c) => c.categoryCode));
                  for (const master of categoryMaster) {
                    if (master.IsActive && !existingCodes.has(master.CategoryCode)) {
                      savedCats.push({
                        categoryCode: master.CategoryCode,
                        categoryName: master.CategoryName,
                        qtyUom: master.QtyUOM,
                        sortOrder: master.SortOrder,
                        unitPriceDivisor: Number(master.DefaultUnitPrice),
                        weekdayMixPct: 0,
                        weekendHdMixPct: 0,
                      });
                    }
                  }
                  return savedCats.sort((a, b) => a.sortOrder - b.sortOrder);
                })(),
              }));

              setWorksheetTarget({
                targetId: Number(existing.targetId),
                targetYear: Number(existing.targetYear),
                targetQuarter: Number(existing.targetQuarter),
                locationId: existing.locationId ? Number(existing.locationId) : null,
                locationName: String(existing.locationName),
                orgLocationRef: existing.orgLocationRef ? String(existing.orgLocationRef) : null,
                suggestionBasis: (existing.suggestionBasis as 'YOY_TREND' | 'BASIS_ADS' | 'CUSTOM') ?? 'YOY_TREND',
                basisMonthDate: existing.basisMonthDate ? String(existing.basisMonthDate) : null,
                yoyGrowthTargetPct: Number(existing.yoyGrowthTargetPct ?? 0.05),
                avgPerCheckDefault: Number(existing.avgPerCheckDefault ?? 470),
                status: String(existing.status ?? 'APPROVED'),
                remarks: '',
                months: mappedMonths,
              });

              setStatusBanner({
                type: 'info',
                message: `Loaded saved Q${targetQuarter} ${targetYear} target for ${selectedStore}. Click "Suggest Target from Trend" anytime to recalculate from historical sales.`,
              });
              setWorksheetLoading(false);
              return;
            }
          }
        }

        // Otherwise call POST /api/reports/sales-target/suggest
        const suggestRes = await fetch('/api/reports/sales-target/suggest', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            targetYear,
            targetQuarter,
            locationName: selectedStore,
            basisMonthDate: basisMonthDateInput || null,
            yoyGrowthPct: yoyGrowthPctInput / 100,
            avgPerCheck: avgPerCheckInput,
          }),
        });

        if (!suggestRes.ok) {
          throw new Error('Failed to fetch sales target suggestions.');
        }

        const suggestData = (await suggestRes.json()) as {
          calendar: CalendarMonthSummary[];
          monthlySuggestions: MonthlySuggestionRow[];
          categorySuggestions: CategorySuggestionRow[];
        };

        const storeMonthly = suggestData.monthlySuggestions.filter(
          (r) => r.LocationName === selectedStore
        );
        const storeCats = suggestData.categorySuggestions.filter(
          (r) => r.LocationName === selectedStore
        );

        if (storeMonthly.length === 0) {
          setWorksheetTarget(
            buildBlankWorksheet(selectedStore, targetYear, targetQuarter, suggestData.calendar)
          );
          setStatusBanner({
            type: 'warning',
            message: `No historical DSR data found for ${selectedStore}; initialized blank Q${targetQuarter} ${targetYear} worksheet with default template settings.`,
          });
          return;
        }

        const firstRow = storeMonthly[0];
        const resolvedBasis: 'YOY_TREND' | 'BASIS_ADS' =
          basisOption === 'AUTO'
            ? firstRow.RecommendedBasis
            : basisOption === 'BASIS_ADS'
              ? 'BASIS_ADS'
              : 'YOY_TREND';

        const months: EditableMonthTarget[] = storeMonthly.map((mRow) => {
          const calInfo = suggestData.calendar.find(
            (c) => Number(c.TargetMonth) === Number(mRow.TargetMonth)
          );

          const chosenTarget =
            resolvedBasis === 'BASIS_ADS'
              ? Number(mRow.SuggestedTargetBasisADS || mRow.SuggestedNetSales || 0)
              : Number(mRow.SuggestedTargetYoY || mRow.SuggestedNetSales || 0);

          const wdPct = Number(mRow.SuggestedWeekdaySalesPct ?? 0.5);
          const wePct = Number((1 - wdPct).toFixed(6));

          const selectedTemplate = mixSourceMode.startsWith('template:')
            ? mixTemplates.find(
                (t) => t.templateId === Number(mixSourceMode.slice('template:'.length))
              )
            : null;

          const cats: EditableCategoryMix[] = storeCats.map((cRow) => {
            const tplItem = selectedTemplate?.items.find(
              (i) => i.categoryCode === cRow.CategoryCode
            );
            return {
              categoryCode: cRow.CategoryCode,
              categoryName: cRow.CategoryName,
              qtyUom: cRow.QtyUOM,
              sortOrder: Number(cRow.SortOrder),
              unitPriceDivisor:
                selectedTemplate &&
                tplItem?.unitPriceDivisor != null &&
                Number(tplItem.unitPriceDivisor) > 0
                  ? Number(tplItem.unitPriceDivisor)
                  : Number(cRow.DefaultUnitPrice),
              weekdayMixPct: selectedTemplate
                ? Number(tplItem?.weekdayMixPct ?? 0)
                : mixSourceMode === 'historical'
                  ? Number(cRow.SuggestedWeekdayMixPct)
                  : Number(cRow.DefaultMixPct),
              weekendHdMixPct: selectedTemplate
                ? Number(tplItem?.weekendHdMixPct ?? 0)
                : mixSourceMode === 'historical'
                  ? Number(cRow.SuggestedWeekendHdMixPct)
                  : Number(cRow.DefaultMixPct),
            };
          });

          return {
            targetMonth: Number(mRow.TargetMonth),
            monthName: mRow.MonthName,
            targetNetSales: Math.round(chosenTarget * 100) / 100,
            suggestedNetSales: Math.round(chosenTarget * 100) / 100,
            suggestedTargetYoY: Number(mRow.SuggestedTargetYoY ?? 0),
            suggestedTargetBasisAds: Number(mRow.SuggestedTargetBasisADS ?? 0),
            lastYearNetSales: Number(mRow.LastYearNetSales ?? 0),
            basisMonthAds: Number(mRow.BasisMonthADS ?? 0),
            seasonalAdjPct: 0,
            lessHalfDays: 0,
            totalOperatingDays: Number(mRow.TotalOperatingDays),
            weekdayDays: Number(mRow.WeekdayDays),
            weekendHdDays: Number(mRow.WeekendHdDays),
            holidayRemarks: calInfo?.HolidayRemarks ?? '',
            weekdaySalesPct: wdPct,
            weekendHdSalesPct: wePct,
            avgPerCheckWeekday: Number(avgPerCheckInput || 470),
            avgPerCheckWeekendHd: Number(avgPerCheckInput || 470),
            historicalAvgPerCheck: Number(mRow.HistoricalAvgPerCheck ?? 470),
            categories: cats,
          };
        });

        setWorksheetTarget({
          targetYear,
          targetQuarter,
          locationId: firstRow.LocationID,
          locationName: firstRow.LocationName,
          orgLocationRef: firstRow.OrgLocationRef,
          suggestionBasis: resolvedBasis,
          basisMonthDate: firstRow.BasisMonthDate,
          yoyGrowthTargetPct: yoyGrowthPctInput / 100,
          avgPerCheckDefault: avgPerCheckInput,
          status: 'APPROVED',
          remarks: '',
          months,
        });

        setStatusBanner({
          type: 'success',
          message: `Generated Q${targetQuarter} ${targetYear} target suggestion for ${selectedStore} (${
            resolvedBasis === 'YOY_TREND'
              ? `Same Quarter Last Year + ${yoyGrowthPctInput}% YoY Trend`
              : `Basis Month ADS (${firstRow.BasisMonthDate || 'Latest'})`
          }). Review and click "Save Quarter Target" to persist.`,
        });
      } catch (err) {
        console.error('Error loading/suggesting Sales Target:', err);
        setStatusBanner({
          type: 'danger',
          message: err instanceof Error ? err.message : 'Failed to load sales target data.',
        });
      } finally {
        setWorksheetLoading(false);
      }
    },
    [
      authHeaders,
      avgPerCheckInput,
      basisMonthDateInput,
      basisOption,
      buildBlankWorksheet,
      categoryMaster,
      mixSourceMode,
      mixTemplates,
      selectedStore,
      targetQuarter,
      targetYear,
      yoyGrowthPctInput,
    ]
  );

  // Auto-load when selectedStore, targetYear, or targetQuarter changes
  useEffect(() => {
    if (selectedStore && activeTab === 'worksheet') {
      void loadSavedOrSuggest('load-or-suggest');
    }
  }, [selectedStore, targetYear, targetQuarter, activeTab, loadSavedOrSuggest]);

  // Save current Store Quarter Target
  const handleSaveTarget = async () => {
    if (!worksheetTarget) return;
    setSavingTarget(true);
    setStatusBanner(null);

    try {
      const res = await fetch('/api/reports/sales-target', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(worksheetTarget),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save quarterly sales target.');
      }

      setStatusBanner({
        type: 'success',
        message: `Successfully saved Q${worksheetTarget.targetQuarter} ${worksheetTarget.targetYear} Sales Target for ${worksheetTarget.locationName}!`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Error saving sales target.',
      });
    } finally {
      setSavingTarget(false);
    }
  };

  // Worksheet mutation helpers
  const updateMonthField = (
    monthIndex: number,
    updater: (prev: EditableMonthTarget) => EditableMonthTarget
  ) => {
    setWorksheetTarget((prev) => {
      if (!prev) return prev;
      const nextMonths = prev.months.map((m, idx) => (idx === monthIndex ? updater(m) : m));
      return { ...prev, months: nextMonths };
    });
  };

  const updateCategoryField = (
    monthIndex: number,
    catIndex: number,
    updater: (prevCat: EditableCategoryMix) => EditableCategoryMix
  ) => {
    updateMonthField(monthIndex, (m) => ({
      ...m,
      categories: m.categories.map((c, idx) => (idx === catIndex ? updater(c) : c)),
    }));
  };

  const updateCategoryPriceAllMonths = (catIndex: number, newPrice: number) => {
    setWorksheetTarget((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        months: prev.months.map((m) => ({
          ...m,
          categories: m.categories.map((c, idx) =>
            idx === catIndex ? { ...c, unitPriceDivisor: newPrice } : c
          ),
        })),
      };
    });
  };

  // Computed metrics for the 3 months in the worksheet
  const computedMonths = useMemo(() => {
    if (!worksheetTarget) return [];
    return worksheetTarget.months.map((m) => ({
      raw: m,
      calc: computeMonthMetrics(m),
    }));
  }, [worksheetTarget]);

  const quarterWorksheetTotals = useMemo(() => {
    let totalTargetSales = 0;
    let totalLastYearSales = 0;
    let totalDays = 0;
    let totalCustomers = 0;

    for (const cm of computedMonths) {
      totalTargetSales += cm.raw.targetNetSales;
      totalLastYearSales += cm.raw.lastYearNetSales;
      totalDays += cm.raw.totalOperatingDays;
      totalCustomers += cm.calc.monthlyCustomerCount;
    }

    const quarterAds = totalDays > 0 ? totalTargetSales / totalDays : 0;
    const vsLastYearPct =
      totalLastYearSales > 0
        ? ((totalTargetSales - totalLastYearSales) / totalLastYearSales) * 100
        : 0;

    return {
      totalTargetSales,
      totalLastYearSales,
      totalDays,
      totalCustomers,
      quarterAds,
      vsLastYearPct,
    };
  }, [computedMonths]);

  // 3. Load Analytics Data
  const fetchAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    try {
      const res = await fetch('/api/reports/sales-target/analytics', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          targetYear,
          targetQuarter: analyticsQuarter,
          locationName: analyticsStore || 'ALL',
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to load sales target analytics.');
      }

      const data = (await res.json()) as {
        summary: AnalyticsSummaryRow[];
        weekdayWeekendBreakdown: AnalyticsWeekdayWeekendRow[];
        categoryBreakdown: AnalyticsCategoryRow[];
      };

      setAnalyticsSummary(data.summary ?? []);
      setAnalyticsWeekdayWeekend(data.weekdayWeekendBreakdown ?? []);
      setAnalyticsCategories(data.categoryBreakdown ?? []);
    } catch (err) {
      console.error('Error loading analytics:', err);
    } finally {
      setAnalyticsLoading(false);
    }
  }, [analyticsQuarter, analyticsStore, authHeaders, targetYear]);

  useEffect(() => {
    if (activeTab === 'analytics') {
      void fetchAnalytics();
    }
  }, [activeTab, fetchAnalytics]);

  // Filtered analytics datasets based on month filter
  const filteredAnalyticsSummary = useMemo(() => {
    if (!analyticsMonthFilter) return analyticsSummary;
    return analyticsSummary.filter((r) => Number(r.TargetMonth) === analyticsMonthFilter);
  }, [analyticsMonthFilter, analyticsSummary]);

  const filteredAnalyticsWdWe = useMemo(() => {
    if (!analyticsMonthFilter) return analyticsWeekdayWeekend;
    return analyticsWeekdayWeekend.filter((r) => Number(r.TargetMonth) === analyticsMonthFilter);
  }, [analyticsMonthFilter, analyticsWeekdayWeekend]);

  const filteredAnalyticsCategories = useMemo(() => {
    if (!analyticsMonthFilter) return analyticsCategories;
    return analyticsCategories.filter((r) => Number(r.TargetMonth) === analyticsMonthFilter);
  }, [analyticsCategories, analyticsMonthFilter]);

  // Consolidated Analytics KPIs
  const analyticsKpis = useMemo(() => {
    let targetSales = 0;
    let actualNet = 0;
    let actualGross = 0;
    let lastYearNet = 0;
    let targetCustomers = 0;
    let actualCustomers = 0;
    let totalTargetDays = 0;
    let totalActualDays = 0;

    for (const r of filteredAnalyticsSummary) {
      targetSales += Number(r.TargetNetSales || 0);
      actualNet += Number(r.ActualNetSales || 0);
      actualGross += Number(r.ActualGrossSales || 0);
      lastYearNet += Number(r.LastYearNetSales || 0);
      targetCustomers += Number(r.TargetCustomerCount || 0);
      actualCustomers += Number(r.ActualCustomerCount || 0);
      totalTargetDays += Number(r.TotalOperatingDays || 0);
      totalActualDays += Number(r.ActualOperatingDays || 0);
    }

    const primaryActual = analyticsSalesMetric === 'gross' ? actualGross : actualNet;
    const variance = primaryActual - targetSales;
    const achievementPct = targetSales > 0 ? (primaryActual / targetSales) * 100 : 0;
    const yoyGrowthPct =
      lastYearNet > 0 ? ((actualNet - lastYearNet) / lastYearNet) * 100 : 0;
    const actualAvgCheck = actualCustomers > 0 ? actualNet / actualCustomers : 0;
    const targetAds = totalTargetDays > 0 ? targetSales / totalTargetDays : 0;
    const actualAds = totalActualDays > 0 ? primaryActual / totalActualDays : 0;

    return {
      targetSales,
      actualNet,
      actualGross,
      primaryActual,
      variance,
      achievementPct,
      lastYearNet,
      yoyGrowthPct,
      targetCustomers,
      actualCustomers,
      actualAvgCheck,
      targetAds,
      actualAds,
    };
  }, [analyticsSalesMetric, filteredAnalyticsSummary]);

  // Consolidated Category Summary across filtered stores/months
  const consolidatedCategoryAnalytics = useMemo(() => {
    const map = new Map<
      string,
      {
        categoryCode: string;
        categoryName: string;
        qtyUom: string;
        sortOrder: number;
        unitPriceDivisor: number;
        targetSales: number;
        actualNetSales: number;
        actualGrossSales: number;
        targetQty: number;
        actualQty: number;
      }
    >();

    for (const r of filteredAnalyticsCategories) {
      const existing = map.get(r.CategoryCode);
      if (!existing) {
        map.set(r.CategoryCode, {
          categoryCode: r.CategoryCode,
          categoryName: r.CategoryName,
          qtyUom: r.QtyUOM,
          sortOrder: Number(r.CategorySortOrder || 1),
          unitPriceDivisor: Number(r.UnitPriceDivisor || 0),
          targetSales: Number(r.TargetCategorySales || 0),
          actualNetSales: Number(r.ActualCategoryNetSales || 0),
          actualGrossSales: Number(r.ActualCategoryGrossSales || 0),
          targetQty: Number(r.TargetCategoryQty || 0),
          actualQty: Number(r.ActualCategoryQty || 0),
        });
      } else {
        existing.targetSales += Number(r.TargetCategorySales || 0);
        existing.actualNetSales += Number(r.ActualCategoryNetSales || 0);
        existing.actualGrossSales += Number(r.ActualCategoryGrossSales || 0);
        existing.targetQty += Number(r.TargetCategoryQty || 0);
        existing.actualQty += Number(r.ActualCategoryQty || 0);
      }
    }

    return Array.from(map.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  }, [filteredAnalyticsCategories]);

  // 4. Load Calendar & Holidays in Settings Tab
  const fetchCalendarSettings = useCallback(async () => {
    setCalendarLoading(true);
    try {
      const res = await fetch(`/api/reports/sales-target/calendar?year=${targetYear}`, {
        headers: authHeaders,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          monthlySummary: CalendarMonthSummary[];
          holidays: CalendarHolidayItem[];
        };
        setCalendarSummary(data.monthlySummary ?? []);
        setHolidays(data.holidays ?? []);
      }
    } catch (err) {
      console.error('Error fetching calendar settings:', err);
    } finally {
      setCalendarLoading(false);
    }
  }, [authHeaders, targetYear]);

  useEffect(() => {
    if (activeTab === 'settings') {
      void fetchCalendarSettings();
    }
  }, [activeTab, fetchCalendarSettings]);

  const handleSaveHoliday = async () => {
    if (!newHolidayDate || !newHolidayName.trim()) return;
    try {
      const res = await fetch('/api/reports/sales-target/calendar/holidays', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          holidayDate: newHolidayDate,
          holidayName: newHolidayName.trim(),
          holidayType: newHolidayType,
          treatAsWeekend: true,
          remarks: newHolidayRemarks.trim() || null,
          isActive: true,
        }),
      });
      if (res.ok) {
        setNewHolidayDate('');
        setNewHolidayName('');
        setNewHolidayRemarks('');
        await fetchCalendarSettings();
      }
    } catch (err) {
      console.error('Failed to save holiday:', err);
    }
  };

  // Live summary of active Default Mix % from tbl_sales_target_category for the dropdown label
  const defaultMixSummary = useMemo(() => {
    const active = categoryMaster
      .filter((c) => c.IsActive)
      .sort((a, b) => a.SortOrder - b.SortOrder);
    const totalPct = active.reduce((sum, c) => sum + Number(c.DefaultMixPct || 0), 0);
    const nonZeroParts = active
      .filter((c) => Number(c.DefaultMixPct || 0) > 0)
      .map((c) => `${Number((Number(c.DefaultMixPct) * 100).toFixed(2))}`);
    return {
      totalPct,
      label:
        nonZeroParts.length > 0
          ? `Template Default (${nonZeroParts.join('/')})`
          : 'Template Default (Category Defaults)',
    };
  }, [categoryMaster]);

  const formatTemplateMixPreview = useCallback(
    (tpl: CategoryMixTemplate): string => {
      const activeSorted = categoryMaster
        .filter((c) => c.IsActive)
        .sort((a, b) => a.SortOrder - b.SortOrder);
      const itemMap = new Map(tpl.items.map((i) => [i.categoryCode, i]));
      const parts = activeSorted
        .map((c) => Number(itemMap.get(c.CategoryCode)?.weekdayMixPct ?? 0))
        .filter((v) => v > 0)
        .map((v) => `${Number((v * 100).toFixed(2))}`);
      return parts.length > 0 ? parts.join('/') : '0%';
    },
    [categoryMaster]
  );

  const openNewTemplateForm = () => {
    const activeCats = categoryMaster
      .filter((c) => c.IsActive)
      .sort((a, b) => a.SortOrder - b.SortOrder);
    setEditingTemplateId(null);
    setTemplateNameInput('');
    setTemplateItemsDraft(
      activeCats.map((c) => ({
        categoryCode: c.CategoryCode,
        categoryName: c.CategoryName,
        unitPriceDivisor: Number(c.DefaultUnitPrice || 0),
        weekdayMixPct: Number(c.DefaultMixPct || 0),
        weekendHdMixPct: Number(c.DefaultMixPct || 0),
      }))
    );
    setTemplateFormOpen(true);
  };

  const openEditTemplateForm = (tpl: CategoryMixTemplate) => {
    const activeCats = categoryMaster
      .filter((c) => c.IsActive)
      .sort((a, b) => a.SortOrder - b.SortOrder);
    const itemMap = new Map(tpl.items.map((i) => [i.categoryCode, i]));
    setEditingTemplateId(tpl.templateId);
    setTemplateNameInput(tpl.templateName);
    setTemplateItemsDraft(
      activeCats.map((c) => {
        const found = itemMap.get(c.CategoryCode);
        return {
          categoryCode: c.CategoryCode,
          categoryName: c.CategoryName,
          unitPriceDivisor:
            found?.unitPriceDivisor != null && Number(found.unitPriceDivisor) > 0
              ? Number(found.unitPriceDivisor)
              : Number(c.DefaultUnitPrice || 0),
          weekdayMixPct: Number(found?.weekdayMixPct ?? 0),
          weekendHdMixPct: Number(found?.weekendHdMixPct ?? 0),
        };
      })
    );
    setTemplateFormOpen(true);
  };

  const handleSaveMixTemplate = async () => {
    const cleanName = templateNameInput.trim();
    if (!cleanName) {
      setStatusBanner({ type: 'warning', message: 'Please enter a template name.' });
      return;
    }
    setSavingTemplate(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/reports/sales-target/mix-templates', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          templateId: editingTemplateId ?? undefined,
          templateName: cleanName,
          items: templateItemsDraft.map((i) => ({
            categoryCode: i.categoryCode,
            unitPriceDivisor: i.unitPriceDivisor,
            weekdayMixPct: i.weekdayMixPct,
            weekendHdMixPct: i.weekendHdMixPct,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save category mix template.');
      }
      await fetchMixTemplates();
      setTemplateFormOpen(false);
      setEditingTemplateId(null);
      setStatusBanner({
        type: 'success',
        message: data.message || `Saved private template "${cleanName}".`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Failed to save category mix template.',
      });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteMixTemplate = async (tpl: CategoryMixTemplate) => {
    setDeletingTemplateId(tpl.templateId);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/reports/sales-target/mix-templates/${tpl.templateId}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete template.');
      }
      if (mixSourceMode === `template:${tpl.templateId}`) {
        setMixSourceMode('default');
      }
      if (editingTemplateId === tpl.templateId) {
        setTemplateFormOpen(false);
        setEditingTemplateId(null);
      }
      await fetchMixTemplates();
      setStatusBanner({
        type: 'info',
        message: `Deleted template "${tpl.templateName}".`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Failed to delete template.',
      });
    } finally {
      setDeletingTemplateId(null);
    }
  };

  // Apply selected Template (or Default Mix) directly onto the open worksheet without overwriting Target Sales
  const handleApplyMixToWorksheet = () => {
    if (!worksheetTarget || mixSourceMode === 'historical') return;

    const selectedTemplate = mixSourceMode.startsWith('template:')
      ? mixTemplates.find(
          (t) => t.templateId === Number(mixSourceMode.slice('template:'.length))
        )
      : null;

    const masterMap = new Map(categoryMaster.map((c) => [c.CategoryCode, c]));
    const tplMap = new Map(selectedTemplate?.items.map((i) => [i.categoryCode, i]) ?? []);

    setWorksheetTarget((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        months: prev.months.map((m) => ({
          ...m,
          categories: m.categories.map((cat) => {
            if (selectedTemplate) {
              const item = tplMap.get(cat.categoryCode);
              const master = masterMap.get(cat.categoryCode);
              return {
                ...cat,
                unitPriceDivisor:
                  item?.unitPriceDivisor != null && Number(item.unitPriceDivisor) > 0
                    ? Number(item.unitPriceDivisor)
                    : Number(master?.DefaultUnitPrice ?? cat.unitPriceDivisor),
                weekdayMixPct: Number(item?.weekdayMixPct ?? 0),
                weekendHdMixPct: Number(item?.weekendHdMixPct ?? 0),
              };
            }
            const master = masterMap.get(cat.categoryCode);
            const pct = Number(master?.DefaultMixPct ?? cat.weekdayMixPct);
            return {
              ...cat,
              unitPriceDivisor: Number(master?.DefaultUnitPrice ?? cat.unitPriceDivisor),
              weekdayMixPct: pct,
              weekendHdMixPct: pct,
            };
          }),
        })),
      };
    });

    setStatusBanner({
      type: 'success',
      message: selectedTemplate
        ? `Applied "${selectedTemplate.templateName}" category mix % & unit prices to all 3 months. Click "Save Quarter Target" to persist.`
        : 'Applied Category Master Default mix % & unit prices to all 3 months. Click "Save Quarter Target" to persist.',
    });
  };

  const handleSaveCategoryMaster = async () => {
    setSavingCategories(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/reports/sales-target/categories', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ categories: categoryMaster }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          (data as { error?: string }).error || 'Failed to save default category settings.'
        );
      }
      setStatusBanner({
        type: 'success',
        message: 'Default category unit prices and mix percentages updated.',
      });
    } catch (err) {
      console.error('Failed to save categories:', err);
      setStatusBanner({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Failed to save default category settings.',
      });
    } finally {
      setSavingCategories(false);
    }
  };

  return (
    <div className="system-sales-workspace salestarget-workspace">
      {/* Page Header & Side-by-Side View Mode Tabs (auto-scales cleanly at 125% DPI) */}
      <div className="salestarget-header-bar mb-3">
        <div className="d-flex align-items-center gap-3 salestarget-header-title-wrap">
          <div className="bom-header-icon-badge d-flex align-items-center justify-content-center rounded-3 flex-shrink-0">
            <Target size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="h5 fw-bold mb-0 bom-main-heading">
              Quarterly Sales Target &amp; Trend Analytics
            </h2>
            <p className="menuitem-subtitle mb-0">
              Set quarterly store targets (Sales ₱ &amp; Category Qty), suggest from YoY/ADS trends, and track achievement.
            </p>
          </div>
        </div>

        {/* View Mode Tab Switcher */}
        <div className="menuitem-tab-switcher flex-shrink-0" role="tablist" aria-label="Sales Target Views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'worksheet'}
            className={`menuitem-tab-btn ${activeTab === 'worksheet' ? 'active' : ''}`}
            onClick={() => setActiveTab('worksheet')}
          >
            <FileSpreadsheet size={15} />
            <span>Target Worksheet</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            className={`menuitem-tab-btn ${activeTab === 'analytics' ? 'active' : ''}`}
            onClick={() => setActiveTab('analytics')}
          >
            <BarChart3 size={15} />
            <span>Target vs. Actual</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'settings'}
            className={`menuitem-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={15} />
            <span>Calendar &amp; Defaults</span>
          </button>
        </div>
      </div>

      {statusBanner && activeTab !== 'analytics' && (
        <div
          className={`alert alert-${statusBanner.type} d-flex align-items-center justify-content-between py-2 px-3 rounded-3 mb-3 shadow-sm`}
          role="alert"
        >
          <div className="d-flex align-items-center gap-2 small fw-medium">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 size={17} />
            ) : (
              <AlertCircle size={17} />
            )}
            <span>{statusBanner.message}</span>
          </div>
          <button
            type="button"
            className="btn-close btn-sm"
            aria-label="Close"
            onClick={() => setStatusBanner(null)}
          />
        </div>
      )}

      {/* ===================================================================
          TAB 1: TARGET SETTING WORKSHEET & SUGGESTION WIZARD
          =================================================================== */}
      {activeTab === 'worksheet' && (
        <>
          {/* Filter & Suggestion Engine Bar */}
          <div className="menuitem-unified-filter-bar mb-3">
            <div className="salestarget-filter-row">
              <div className="salestarget-filter-item is-store">
                <label htmlFor="st-worksheet-store" className="menuitem-filter-label">
                  <StoreIcon size={13} className="me-1" />
                  Store Location
                </label>
                <StoreSearchSelect
                  id="st-worksheet-store"
                  stores={stores}
                  value={selectedStore}
                  onChange={setSelectedStore}
                  placeholder="Type store code (e.g. MGM, MOA)..."
                />
              </div>

              <div className="salestarget-filter-item is-year">
                <label htmlFor="st-year" className="menuitem-filter-label">
                  Target Year
                </label>
                <select
                  id="st-year"
                  className="form-select form-select-sm"
                  value={targetYear}
                  onChange={(e) => setTargetYear(Number(e.target.value))}
                >
                  <option value={2025}>2025</option>
                  <option value={2026}>2026</option>
                  <option value={2027}>2027</option>
                </select>
              </div>

              <div className="salestarget-filter-item is-quarter">
                <label htmlFor="st-quarter" className="menuitem-filter-label">
                  Target Quarter
                </label>
                <select
                  id="st-quarter"
                  className="form-select form-select-sm"
                  value={targetQuarter}
                  onChange={(e) => setTargetQuarter(Number(e.target.value))}
                >
                  <option value={1}>Q1 (Jan – Mar)</option>
                  <option value={2}>Q2 (Apr – Jun)</option>
                  <option value={3}>Q3 (Jul – Sep)</option>
                  <option value={4}>Q4 (Oct – Dec)</option>
                </select>
              </div>

              <div className="salestarget-filter-item is-formula">
                <label htmlFor="st-basis" className="menuitem-filter-label">
                  Suggestion Formula
                </label>
                <select
                  id="st-basis"
                  className="form-select form-select-sm"
                  value={basisOption}
                  onChange={(e) => setBasisOption(e.target.value as SuggestionBasisOption)}
                >
                  <option value="AUTO">Auto (YoY if LY exists, else ADS)</option>
                  <option value="YOY_TREND">Same Quarter Last Year + YoY %</option>
                  <option value="BASIS_ADS">Basis Month ADS × Operating Days</option>
                </select>
              </div>

              <div className="salestarget-filter-item is-yoy">
                <label htmlFor="st-yoy-pct" className="menuitem-filter-label">
                  YoY Growth %
                </label>
                <div className="input-group input-group-sm">
                  <input
                    id="st-yoy-pct"
                    type="number"
                    step="0.5"
                    className="form-control"
                    value={yoyGrowthPctInput}
                    onChange={(e) => setYoyGrowthPctInput(Number(e.target.value))}
                  />
                  <span className="input-group-text">%</span>
                </div>
              </div>

              <div className="salestarget-filter-item is-avgcheck">
                <label htmlFor="st-avg-check" className="menuitem-filter-label">
                  Avg / Check
                </label>
                <div className="input-group input-group-sm">
                  <span className="input-group-text">₱</span>
                  <input
                    id="st-avg-check"
                    type="number"
                    step="5"
                    className="form-control"
                    value={avgPerCheckInput}
                    onChange={(e) => setAvgPerCheckInput(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="salestarget-filter-item is-mixsource">
                <label htmlFor="st-mix-mode" className="menuitem-filter-label">
                  Category % Mix Source
                </label>
                <select
                  id="st-mix-mode"
                  className="form-select form-select-sm"
                  value={mixSourceMode}
                  onChange={(e) => setMixSourceMode(e.target.value as MixSourceMode)}
                >
                  <option value="default">{defaultMixSummary.label}</option>
                  <option value="historical">Store Historical Actual Mix %</option>
                  {mixTemplates.length > 0 && (
                    <optgroup label="My Saved Templates">
                      {mixTemplates.map((tpl) => (
                        <option key={tpl.templateId} value={`template:${tpl.templateId}`}>
                          {tpl.templateName} ({formatTemplateMixPreview(tpl)})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {basisOption === 'BASIS_ADS' && (
                <div className="salestarget-filter-item is-basismonth">
                  <label htmlFor="st-basis-month" className="menuitem-filter-label">
                    Basis Month (Optional)
                  </label>
                  <input
                    id="st-basis-month"
                    type="date"
                    className="form-control form-control-sm"
                    value={basisMonthDateInput}
                    onChange={(e) => setBasisMonthDateInput(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* Action Buttons Row */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3 pt-3 border-top">
              <div className="d-flex flex-wrap align-items-center gap-2">
                <button
                  type="button"
                  className="btn btn-warning salestarget-action-btn"
                  disabled={worksheetLoading || !selectedStore}
                  onClick={() => void loadSavedOrSuggest('force-suggest')}
                >
                  <Sparkles size={15} />
                  <span>
                    {worksheetLoading
                      ? 'Calculating Suggestion...'
                      : `Suggest Q${targetQuarter} ${targetYear} Target from Trend`}
                  </span>
                </button>

                <button
                  type="button"
                  className="btn btn-outline-secondary salestarget-action-btn"
                  disabled={worksheetLoading || !selectedStore}
                  onClick={() => void loadSavedOrSuggest('load-or-suggest')}
                >
                  <RefreshCw size={14} />
                  <span>Reload Saved</span>
                </button>

                {worksheetTarget && mixSourceMode !== 'historical' && (
                  <button
                    type="button"
                    className="btn btn-outline-primary salestarget-action-btn"
                    onClick={handleApplyMixToWorksheet}
                    title="Apply the chosen Category % Mix template to all 3 months while keeping your current Target Sales"
                  >
                    <Copy size={14} />
                    <span>Apply Selected Mix</span>
                  </button>
                )}
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                {worksheetTarget && (
                  <button
                    type="button"
                    className="btn rof-export-btn rof-export-btn-excel salestarget-action-btn"
                    onClick={() => exportWorksheetToExcel(worksheetTarget)}
                    title="Download Styled Excel Target Worksheet (.xlsx)"
                  >
                    <FileSpreadsheet size={15} />
                    <span>Export Excel (.xlsx)</span>
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-success salestarget-action-btn"
                  disabled={savingTarget || !worksheetTarget}
                  onClick={() => void handleSaveTarget()}
                >
                  <Save size={15} />
                  <span>{savingTarget ? 'Saving...' : 'Save Quarter Target'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Quarter Summary KPI Strip */}
          {worksheetTarget && (
            <div className="salestarget-kpi-grid mb-3">
              <div className="menuitem-kpi-card">
                <div className="menuitem-kpi-label">
                  Q{worksheetTarget.targetQuarter} {worksheetTarget.targetYear} Total Target Net Sales
                </div>
                <div className="salestarget-kpi-value text-primary">
                  ₱{formatMoney(quarterWorksheetTotals.totalTargetSales)}
                </div>
                <div className="menuitem-kpi-subtext">
                  Store: <strong>{worksheetTarget.locationName}</strong> ({worksheetTarget.orgLocationRef || 'Store'})
                </div>
              </div>

              <div className="menuitem-kpi-card">
                <div className="menuitem-kpi-label">
                  Quarter Average Daily Sales (ADS)
                </div>
                <div className="salestarget-kpi-value">
                  ₱{formatMoney(quarterWorksheetTotals.quarterAds)}
                </div>
                <div className="menuitem-kpi-subtext">
                  Across <strong>{quarterWorksheetTotals.totalDays}</strong> operating days in Q{worksheetTarget.targetQuarter}
                </div>
              </div>

              <div className="menuitem-kpi-card">
                <div className="menuitem-kpi-label">
                  Same Quarter Last Year ({worksheetTarget.targetYear - 1} Q{worksheetTarget.targetQuarter})
                </div>
                <div className="salestarget-kpi-value">
                  ₱{formatMoney(quarterWorksheetTotals.totalLastYearSales)}
                </div>
                <div
                  className={`menuitem-kpi-subtext fw-semibold ${
                    quarterWorksheetTotals.vsLastYearPct >= 0
                      ? 'text-success'
                      : 'text-danger'
                  }`}
                >
                  {quarterWorksheetTotals.totalLastYearSales > 0
                    ? `${quarterWorksheetTotals.vsLastYearPct >= 0 ? '+' : ''}${quarterWorksheetTotals.vsLastYearPct.toFixed(2)}% vs. Last Year`
                    : 'New Store / Using Basis Month ADS'}
                </div>
              </div>

              <div className="menuitem-kpi-card">
                <div className="menuitem-kpi-label">
                  Target Quarter Customer Count (@ ₱{formatMoney(worksheetTarget.avgPerCheckDefault)})
                </div>
                <div className="salestarget-kpi-value">
                  {formatQty(quarterWorksheetTotals.totalCustomers, 0)} checks
                </div>
                <div className="menuitem-kpi-subtext">
                  Formula: Daily Target Sales ÷ Average Per Check
                </div>
              </div>
            </div>
          )}

          {/* Interactive 3-Month Excel-Style Target Worksheet */}
          {worksheetTarget && computedMonths.length > 0 && (
            <div className="card border rounded-4 shadow-sm bg-white mb-4">
              <div className="card-header bg-white border-bottom py-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
                <div>
                  <h5 className="h6 fw-bold mb-0">
                    Store Target Breakdown Matrix — {worksheetTarget.locationName} (Q{worksheetTarget.targetQuarter} {worksheetTarget.targetYear})
                  </h5>
                  <small className="text-secondary">
                    Edit Monthly Target Sales, Weekday/Weekend % Split, Average Per Check, or Category Mix % below — all daily Sales &amp; Qty (PCS/BOXES) update automatically.
                  </small>
                </div>
                <span className="badge text-bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 px-3 py-2">
                  Basis: {worksheetTarget.suggestionBasis}
                </span>
              </div>

              <div className="table-responsive">
                <table className="table table-bordered table-sm align-middle mb-0 salestarget-matrix-table">
                  <thead className="table-light text-center">
                    <tr>
                      <th rowSpan={2} className="text-start ps-3 st-col-particulars">
                        PARTICULARS
                      </th>
                      <th rowSpan={2} className="st-col-uom">
                        PRICE / UOM
                      </th>
                      {computedMonths.map((cm) => (
                        <th key={cm.raw.targetMonth} colSpan={2} className="py-2 bg-primary bg-opacity-10 text-dark">
                          <div className="fw-bold text-uppercase">{cm.raw.monthName} {worksheetTarget.targetYear}</div>
                          {cm.raw.holidayRemarks && (
                            <div className="text-secondary fw-normal" style={{ fontSize: '0.7rem' }}>
                              Holidays: {cm.raw.holidayRemarks}
                            </div>
                          )}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      {computedMonths.map((cm) => (
                        <Fragment key={`subhdr-${cm.raw.targetMonth}`}>
                          <th className="bg-light text-secondary fw-semibold st-col-daytype">
                            WEEKDAYS
                          </th>
                          <th className="bg-warning bg-opacity-10 text-dark fw-semibold st-col-daytype">
                            WEEKENDS / HD
                          </th>
                        </Fragment>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {/* ROW 1: MONTHLY TARGET NET SALES (Editable) */}
                    <tr className="bg-primary bg-opacity-10">
                      <td className="fw-bold ps-3">MONTHLY TARGET NET SALES (₱)</td>
                      <td className="text-center text-secondary">PHP</td>
                      {computedMonths.map((cm, mIdx) => (
                        <td key={cm.raw.targetMonth} colSpan={2} className="p-2">
                          <div className="input-group input-group-sm mb-1">
                            <span className="input-group-text fw-bold">₱</span>
                            <input
                              type="number"
                              step="1000"
                              className="form-control fw-bold text-end"
                              value={cm.raw.targetNetSales}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  targetNetSales: val,
                                }));
                              }}
                            />
                          </div>
                          <div className="d-flex flex-wrap justify-content-between gap-1" style={{ fontSize: '0.71rem' }}>
                            <button
                              type="button"
                              className="btn btn-link btn-sm p-0 text-decoration-none"
                              onClick={() =>
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  targetNetSales: Math.round(prev.suggestedTargetYoY * 100) / 100,
                                }))
                              }
                              title="Click to apply YoY Trend suggestion"
                            >
                              YoY: ₱{formatMoney(cm.raw.suggestedTargetYoY)}
                            </button>
                            <button
                              type="button"
                              className="btn btn-link btn-sm p-0 text-decoration-none text-secondary"
                              onClick={() =>
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  targetNetSales: Math.round(prev.suggestedTargetBasisAds * 100) / 100,
                                }))
                              }
                              title="Click to apply Basis Month ADS suggestion"
                            >
                              Basis ADS: ₱{formatMoney(cm.raw.suggestedTargetBasisAds)}
                            </button>
                          </div>
                        </td>
                      ))}
                    </tr>

                    {/* ROW 2: LAST YEAR ACTUAL & BASIS ADS REFERENCE */}
                    <tr className="text-secondary" style={{ fontSize: '0.75rem' }}>
                      <td className="ps-3">Historical Reference (LY Sales / Basis ADS)</td>
                      <td className="text-center">Ref</td>
                      {computedMonths.map((cm) => (
                        <Fragment key={`ref-${cm.raw.targetMonth}`}>
                          <td className="text-end">
                            LY: ₱{formatMoney(cm.raw.lastYearNetSales)}
                          </td>
                          <td className="text-end">
                            Basis ADS: ₱{formatMoney(cm.raw.basisMonthAds)}
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 3: MONTHLY ADS */}
                    <tr>
                      <td className="fw-semibold ps-3">MONTHLY ADS (Target ÷ Total Days)</td>
                      <td className="text-center text-secondary">PHP / Day</td>
                      {computedMonths.map((cm) => (
                        <Fragment key={`adsrow-${cm.raw.targetMonth}`}>
                          <td className="text-end fw-bold text-primary">
                            ₱{formatMoney(cm.calc.monthlyAds)}
                          </td>
                          <td className="text-center text-secondary">
                            {cm.raw.totalOperatingDays} total days
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 4: OPERATING DAYS (WEEKDAYS vs WEEKENDS/HD) */}
                    <tr>
                      <td className="fw-semibold ps-3">NUMBER OF OPERATING DAYS</td>
                      <td className="text-center text-secondary">Days</td>
                      {computedMonths.map((cm, mIdx) => (
                        <Fragment key={`opdays-${cm.raw.targetMonth}`}>
                          <td className="p-1">
                            <input
                              type="number"
                              min={0}
                              max={31}
                              className="form-control form-control-sm text-center"
                              value={cm.raw.weekdayDays}
                              onChange={(e) => {
                                const wd = Number(e.target.value);
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  weekdayDays: wd,
                                  totalOperatingDays: wd + prev.weekendHdDays,
                                }));
                              }}
                            />
                          </td>
                          <td className="p-1 bg-warning bg-opacity-10">
                            <input
                              type="number"
                              min={0}
                              max={31}
                              className="form-control form-control-sm text-center"
                              value={cm.raw.weekendHdDays}
                              onChange={(e) => {
                                const we = Number(e.target.value);
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  weekendHdDays: we,
                                  totalOperatingDays: prev.weekdayDays + we,
                                }));
                              }}
                            />
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 5: % SALES SHARE (WEEKDAYS % vs WEEKENDS/HD %) */}
                    <tr>
                      <td className="fw-semibold ps-3">% SHARE OF MONTHLY SALES</td>
                      <td className="text-center text-secondary">% Split</td>
                      {computedMonths.map((cm, mIdx) => (
                        <Fragment key={`split-${cm.raw.targetMonth}`}>
                          <td className="p-1">
                            <div className="input-group input-group-sm">
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={100}
                                className="form-control text-end"
                                value={Number((cm.raw.weekdaySalesPct * 100).toFixed(2))}
                                onChange={(e) => {
                                  const pct = Math.min(100, Math.max(0, Number(e.target.value))) / 100;
                                  updateMonthField(mIdx, (prev) => ({
                                    ...prev,
                                    weekdaySalesPct: pct,
                                    weekendHdSalesPct: Number((1 - pct).toFixed(6)),
                                  }));
                                }}
                              />
                              <span className="input-group-text">%</span>
                            </div>
                          </td>
                          <td className="p-1 bg-warning bg-opacity-10">
                            <div className="input-group input-group-sm">
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={100}
                                className="form-control text-end"
                                value={Number((cm.raw.weekendHdSalesPct * 100).toFixed(2))}
                                onChange={(e) => {
                                  const pct = Math.min(100, Math.max(0, Number(e.target.value))) / 100;
                                  updateMonthField(mIdx, (prev) => ({
                                    ...prev,
                                    weekendHdSalesPct: pct,
                                    weekdaySalesPct: Number((1 - pct).toFixed(6)),
                                  }));
                                }}
                              />
                              <span className="input-group-text">%</span>
                            </div>
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 6: DAILY TARGET SALES (WEEKDAYS vs WEEKENDS/HD) */}
                    <tr className="table-light">
                      <td className="fw-bold ps-3">DAILY TARGET SALES (₱)</td>
                      <td className="text-center text-secondary">PHP / Day</td>
                      {computedMonths.map((cm) => (
                        <Fragment key={`ds-${cm.raw.targetMonth}`}>
                          <td className="text-end fw-bold">
                            ₱{formatMoney(cm.calc.dailyTargetSalesWeekday)}
                          </td>
                          <td className="text-end fw-bold bg-warning bg-opacity-10">
                            ₱{formatMoney(cm.calc.dailyTargetSalesWeekendHd)}
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 7: AVERAGE PER CHECK (Default 470.00) */}
                    <tr>
                      <td className="fw-semibold ps-3">AVERAGE PER CHECK (Default ₱470)</td>
                      <td className="text-center text-secondary">PHP / Check</td>
                      {computedMonths.map((cm, mIdx) => (
                        <Fragment key={`ac-${cm.raw.targetMonth}`}>
                          <td className="p-1">
                            <input
                              type="number"
                              step="5"
                              className="form-control form-control-sm text-end"
                              value={cm.raw.avgPerCheckWeekday}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  avgPerCheckWeekday: val,
                                }));
                              }}
                            />
                          </td>
                          <td className="p-1 bg-warning bg-opacity-10">
                            <input
                              type="number"
                              step="5"
                              className="form-control form-control-sm text-end"
                              value={cm.raw.avgPerCheckWeekendHd}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateMonthField(mIdx, (prev) => ({
                                  ...prev,
                                  avgPerCheckWeekendHd: val,
                                }));
                              }}
                            />
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* ROW 8: DAILY CUSTOMER COUNT */}
                    <tr className="table-light">
                      <td className="fw-bold ps-3">DAILY CUSTOMER COUNT (Checks)</td>
                      <td className="text-center text-secondary">Daily Checks</td>
                      {computedMonths.map((cm) => (
                        <Fragment key={`cc-${cm.raw.targetMonth}`}>
                          <td className="text-end fw-semibold">
                            {formatQty(cm.calc.dailyCustomerCountWeekday, 1)}
                          </td>
                          <td className="text-end fw-semibold bg-warning bg-opacity-10">
                            {formatQty(cm.calc.dailyCustomerCountWeekendHd, 1)}
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* SECTION HEADER: PER CATEGORY % MIX */}
                    <tr className="table-secondary">
                      <td className="fw-bold ps-3 text-uppercase">PER CATEGORY % MIX</td>
                      <td className="text-center fw-bold">UNIT PRICE (₱)</td>
                      {computedMonths.map((cm) => {
                        const wdOk = Math.abs(cm.calc.totalWeekdayMixPct - 1) < 0.005;
                        const weOk = Math.abs(cm.calc.totalWeekendHdMixPct - 1) < 0.005;
                        return (
                          <Fragment key={`mixhdr-${cm.raw.targetMonth}`}>
                            <td
                              className={`text-center fw-bold ${wdOk ? 'text-success' : 'text-danger'}`}
                            >
                              Sum: {formatPct(cm.calc.totalWeekdayMixPct, 1)}
                            </td>
                            <td
                              className={`text-center fw-bold ${weOk ? 'text-success' : 'text-danger'}`}
                            >
                              Sum: {formatPct(cm.calc.totalWeekendHdMixPct, 1)}
                            </td>
                          </Fragment>
                        );
                      })}
                    </tr>

                    {computedMonths[0]?.raw.categories.map((cat0, catIdx) => (
                      <tr key={`mix-${cat0.categoryCode}`}>
                        <td className="ps-3 fw-medium">
                          {cat0.categoryName}{' '}
                          <span className="badge text-bg-light border text-secondary ms-1">
                            {cat0.qtyUom}
                          </span>
                        </td>
                        <td className="p-1">
                          <div className="input-group input-group-sm">
                            <span className="input-group-text">₱</span>
                            <input
                              type="number"
                              step="1"
                              className="form-control text-end"
                              value={cat0.unitPriceDivisor}
                              onChange={(e) =>
                                updateCategoryPriceAllMonths(catIdx, Number(e.target.value))
                              }
                            />
                          </div>
                        </td>
                        {computedMonths.map((cm, mIdx) => {
                          const cat = cm.raw.categories[catIdx];
                          if (!cat) return null;
                          return (
                            <Fragment key={`mcell-${cm.raw.targetMonth}-${cat.categoryCode}`}>
                              <td className="p-1">
                                <div className="input-group input-group-sm">
                                  <input
                                    type="number"
                                    step="0.5"
                                    className="form-control text-end"
                                    value={Number((cat.weekdayMixPct * 100).toFixed(2))}
                                    onChange={(e) => {
                                      const val = Number(e.target.value) / 100;
                                      updateCategoryField(mIdx, catIdx, (prev) => ({
                                        ...prev,
                                        weekdayMixPct: val,
                                      }));
                                    }}
                                  />
                                  <span className="input-group-text">%</span>
                                </div>
                              </td>
                              <td className="p-1 bg-warning bg-opacity-10">
                                <div className="input-group input-group-sm">
                                  <input
                                    type="number"
                                    step="0.5"
                                    className="form-control text-end"
                                    value={Number((cat.weekendHdMixPct * 100).toFixed(2))}
                                    onChange={(e) => {
                                      const val = Number(e.target.value) / 100;
                                      updateCategoryField(mIdx, catIdx, (prev) => ({
                                        ...prev,
                                        weekendHdMixPct: val,
                                      }));
                                    }}
                                  />
                                  <span className="input-group-text">%</span>
                                </div>
                              </td>
                            </Fragment>
                          );
                        })}
                      </tr>
                    ))}

                    {/* SECTION HEADER: DAILY TARGET SALES PER CATEGORY (PHP) */}
                    <tr className="table-secondary">
                      <td colSpan={8} className="fw-bold ps-3 text-uppercase">
                        DAILY TARGET SALES PER CATEGORY (₱) — Daily Target Sales × Category %
                      </td>
                    </tr>

                    {computedMonths[0]?.calc.categories.map((cat0, catIdx) => (
                      <tr key={`csales-${cat0.categoryCode}`}>
                        <td className="ps-3">{cat0.categoryName}</td>
                        <td className="text-center text-secondary">₱{cat0.unitPriceDivisor}</td>
                        {computedMonths.map((cm) => {
                          const c = cm.calc.categories[catIdx];
                          return (
                            <Fragment key={`cscell-${cm.raw.targetMonth}-${cat0.categoryCode}`}>
                              <td className="text-end">
                                ₱{formatMoney(c?.dailySalesWeekday ?? 0)}
                              </td>
                              <td className="text-end bg-warning bg-opacity-10">
                                ₱{formatMoney(c?.dailySalesWeekendHd ?? 0)}
                              </td>
                            </Fragment>
                          );
                        })}
                      </tr>
                    ))}

                    <tr className="table-light fw-bold">
                      <td className="ps-3">TOTAL DAILY CATEGORY SALES CHECK (₱)</td>
                      <td className="text-center text-secondary">Check</td>
                      {computedMonths.map((cm) => (
                        <Fragment key={`tcs-${cm.raw.targetMonth}`}>
                          <td className="text-end text-primary">
                            ₱{formatMoney(cm.calc.totalDailyCategorySalesWeekday)}
                          </td>
                          <td className="text-end text-primary bg-warning bg-opacity-10">
                            ₱{formatMoney(cm.calc.totalDailyCategorySalesWeekendHd)}
                          </td>
                        </Fragment>
                      ))}
                    </tr>

                    {/* SECTION HEADER: DAILY TARGET QTY PER CATEGORY (PCS / BOXES) */}
                    <tr className="table-secondary">
                      <td colSpan={8} className="fw-bold ps-3 text-uppercase">
                        DAILY TARGET QUANTITY PER CATEGORY (PCS / BOXES) — Daily Category Sales ÷ Unit Price
                      </td>
                    </tr>

                    {computedMonths[0]?.calc.categories.map((cat0, catIdx) => (
                      <tr key={`cqty-${cat0.categoryCode}`}>
                        <td className="ps-3 fw-medium">
                          {cat0.categoryName} ({cat0.qtyUom})
                        </td>
                        <td className="text-center text-secondary">{cat0.qtyUom} / Day</td>
                        {computedMonths.map((cm) => {
                          const c = cm.calc.categories[catIdx];
                          return (
                            <Fragment key={`cqcell-${cm.raw.targetMonth}-${cat0.categoryCode}`}>
                              <td className="text-end fw-semibold">
                                {formatQty(c?.dailyQtyWeekday ?? 0, 1)}
                              </td>
                              <td className="text-end fw-semibold bg-warning bg-opacity-10">
                                {formatQty(c?.dailyQtyWeekendHd ?? 0, 1)}
                              </td>
                            </Fragment>
                          );
                        })}
                      </tr>
                    ))}

                    {/* SECTION HEADER: MONTHLY TOTAL CATEGORY TARGETS (SALES & QTY) */}
                    <tr className="table-secondary">
                      <td colSpan={8} className="fw-bold ps-3 text-uppercase">
                        MONTHLY TOTAL CATEGORY TARGETS (TOTAL SALES ₱ &amp; TOTAL QTY PCS/BOXES)
                      </td>
                    </tr>

                    {computedMonths[0]?.calc.categories.map((cat0, catIdx) => (
                      <tr key={`mcat-${cat0.categoryCode}`}>
                        <td className="ps-3 fw-medium">{cat0.categoryName} (Monthly Total)</td>
                        <td className="text-center text-secondary">Sales / {cat0.qtyUom}</td>
                        {computedMonths.map((cm) => {
                          const c = cm.calc.categories[catIdx];
                          return (
                            <Fragment key={`mcatcell-${cm.raw.targetMonth}-${cat0.categoryCode}`}>
                              <td className="text-end">
                                ₱{formatMoney(c?.monthlySales ?? 0)}
                              </td>
                              <td className="text-end fw-bold bg-light">
                                {formatQty(c?.monthlyQty ?? 0, 0)} {cat0.qtyUom}
                              </td>
                            </Fragment>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ===================================================================
          TAB 2: TARGET VS. ACTUAL & YOY ANALYTICAL REPORTS
          =================================================================== */}
      {activeTab === 'analytics' && (
        <>
          {/* Analytics Filters Bar — Fluid Auto-Scaling Flexbox (125% DPI Safe) */}
          <div className="menuitem-unified-filter-bar mb-3">
            <div className="salestarget-filter-row">
              <div className="salestarget-filter-item is-store">
                <label htmlFor="st-analytics-store" className="menuitem-filter-label">
                  <StoreIcon size={13} className="me-1" />
                  Store Scope
                </label>
                <StoreSearchSelect
                  id="st-analytics-store"
                  stores={stores}
                  value={analyticsStore}
                  onChange={setAnalyticsStore}
                  includeAllOption
                  allOptionLabel="ALL STORES (Consolidated)"
                />
              </div>

              <div className="salestarget-filter-item is-year">
                <label htmlFor="st-an-year" className="menuitem-filter-label">
                  Year
                </label>
                <select
                  id="st-an-year"
                  className="form-select form-select-sm"
                  value={targetYear}
                  onChange={(e) => setTargetYear(Number(e.target.value))}
                >
                  <option value={2025}>2025</option>
                  <option value={2026}>2026</option>
                  <option value={2027}>2027</option>
                </select>
              </div>

              <div className="salestarget-filter-item is-quarter">
                <label htmlFor="st-an-quarter" className="menuitem-filter-label">
                  Period / Quarter
                </label>
                <select
                  id="st-an-quarter"
                  className="form-select form-select-sm"
                  value={analyticsQuarter}
                  onChange={(e) => {
                    const nextQtr = Number(e.target.value);
                    setAnalyticsQuarter(nextQtr);
                    if (nextQtr >= 1 && nextQtr <= 4) {
                      setTargetQuarter(nextQtr);
                    }
                    setAnalyticsMonthFilter(0);
                  }}
                >
                  <option value={0}>Yearly (Jan – Dec)</option>
                  <option value={1}>Q1 (Jan – Mar)</option>
                  <option value={2}>Q2 (Apr – Jun)</option>
                  <option value={3}>Q3 (Jul – Sep)</option>
                  <option value={4}>Q4 (Oct – Dec)</option>
                </select>
              </div>

              <div className="salestarget-filter-item is-month">
                <label htmlFor="st-an-month" className="menuitem-filter-label">
                  Month Filter
                </label>
                <select
                  id="st-an-month"
                  className="form-select form-select-sm"
                  value={analyticsMonthFilter}
                  onChange={(e) => setAnalyticsMonthFilter(Number(e.target.value))}
                >
                  <option value={0}>
                    {analyticsQuarter === 0
                      ? 'All 12 Months (Full Year)'
                      : `All 3 Months (Q${analyticsQuarter})`}
                  </option>
                  {getQuarterMonths(analyticsQuarter).map((m) => (
                    <option key={m.month} value={m.month}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="salestarget-filter-item is-metric">
                <label className="menuitem-filter-label d-block">
                  Sales Metric Basis
                </label>
                <div className="btn-group btn-group-sm salestarget-seg-group">
                  <button
                    type="button"
                    className={`btn ${
                      analyticsSalesMetric === 'net'
                        ? 'menuitem-seg-btn-active'
                        : 'menuitem-seg-btn'
                    }`}
                    onClick={() => setAnalyticsSalesMetric('net')}
                  >
                    Net Sales
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      analyticsSalesMetric === 'gross'
                        ? 'menuitem-seg-btn-active'
                        : 'menuitem-seg-btn'
                    }`}
                    onClick={() => setAnalyticsSalesMetric('gross')}
                  >
                    Gross Sales
                  </button>
                </div>
              </div>

              <div className="salestarget-filter-actions">
                <button
                  type="button"
                  className="btn btn-primary salestarget-action-btn"
                  disabled={analyticsLoading}
                  onClick={() => void fetchAnalytics()}
                >
                  <RefreshCw size={14} className={analyticsLoading ? 'spin' : ''} />
                  <span>{analyticsLoading ? 'Loading...' : 'Refresh'}</span>
                </button>

                <button
                  type="button"
                  className="btn rof-export-btn rof-export-btn-excel salestarget-action-btn"
                  disabled={filteredAnalyticsSummary.length === 0}
                  onClick={() => {
                    const selectedMonthObj = getQuarterMonths(analyticsQuarter).find(
                      (m) => m.month === analyticsMonthFilter
                    );
                    exportAnalyticsToExcel({
                      targetYear,
                      targetQuarter: analyticsQuarter,
                      locationName: analyticsStore || 'ALL',
                      monthLabel: selectedMonthObj?.name,
                      salesMetric: analyticsSalesMetric,
                      summary: filteredAnalyticsSummary,
                      weekdayWeekend: filteredAnalyticsWdWe,
                      categories: filteredAnalyticsCategories,
                    });
                  }}
                  title="Download Styled Excel Analytics Workbook (.xlsx)"
                >
                  <FileSpreadsheet size={15} />
                  <span>Export .xlsx</span>
                </button>
              </div>
            </div>
          </div>

          {/* Analytics Executive KPI Cards */}
          <div className="salestarget-kpi-grid mb-3">
            <div className="menuitem-kpi-card">
              <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                <span className="menuitem-kpi-label mb-0">
                  Actual {analyticsSalesMetric === 'gross' ? 'Gross' : 'Net'} Sales vs. Target
                </span>
                <span
                  className={`badge flex-shrink-0 ${
                    analyticsKpis.achievementPct >= 100
                      ? 'text-bg-success'
                      : analyticsKpis.achievementPct >= 85
                        ? 'text-bg-warning'
                        : 'text-bg-danger'
                  }`}
                >
                  {analyticsKpis.achievementPct.toFixed(1)}% Achieved
                </span>
              </div>
              <div className="salestarget-kpi-value">₱{formatMoney(analyticsKpis.primaryActual)}</div>
              <div className="menuitem-kpi-subtext">
                Target: <strong>₱{formatMoney(analyticsKpis.targetSales)}</strong> (Var:{' '}
                <span className={analyticsKpis.variance >= 0 ? 'text-success fw-semibold' : 'text-danger fw-semibold'}>
                  {analyticsKpis.variance >= 0 ? '+' : ''}₱{formatMoney(analyticsKpis.variance)}
                </span>
                )
              </div>
            </div>

            <div className="menuitem-kpi-card">
              <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                <span className="menuitem-kpi-label mb-0">
                  YoY Trend ({targetYear} vs. {targetYear - 1})
                </span>
                <TrendingUp size={16} className="text-primary flex-shrink-0" />
              </div>
              <div
                className={`salestarget-kpi-value ${
                  analyticsKpis.yoyGrowthPct >= 0 ? 'text-success' : 'text-danger'
                }`}
              >
                {analyticsKpis.yoyGrowthPct >= 0 ? '+' : ''}
                {analyticsKpis.yoyGrowthPct.toFixed(2)}%
              </div>
              <div className="menuitem-kpi-subtext">
                Last Year Net Sales: <strong>₱{formatMoney(analyticsKpis.lastYearNet)}</strong>
              </div>
            </div>

            <div className="menuitem-kpi-card">
              <div className="menuitem-kpi-label mb-1">
                Average Daily Sales (Actual vs. Target ADS)
              </div>
              <div className="salestarget-kpi-value">₱{formatMoney(analyticsKpis.actualAds)}</div>
              <div className="menuitem-kpi-subtext">
                Target ADS: <strong>₱{formatMoney(analyticsKpis.targetAds)}</strong> / day
              </div>
            </div>

            <div className="menuitem-kpi-card">
              <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                <span className="menuitem-kpi-label mb-0">Actual Avg Check &amp; Guest Count</span>
                <Users size={16} className="text-secondary flex-shrink-0" />
              </div>
              <div className="salestarget-kpi-value">₱{formatMoney(analyticsKpis.actualAvgCheck)}</div>
              <div className="menuitem-kpi-subtext">
                Actual Checks: <strong>{formatQty(analyticsKpis.actualCustomers, 0)}</strong> (Target:{' '}
                {formatQty(analyticsKpis.targetCustomers, 0)} @ ₱470)
              </div>
            </div>
          </div>

          {/* Category Performance Visual & Matrix (Both Sales ₱ & Qty PCS/BOXES) */}
          <div className="card border rounded-4 shadow-sm bg-white mb-3">
            <div className="card-header bg-white border-bottom py-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
              <div>
                <h5 className="h6 fw-bold mb-0">
                  Category Target vs. Actual Performance (Sales ₱ &amp; Quantity PCS/BOXES)
                </h5>
                <small className="text-secondary">
                  Compares planned category targets against actual POS item sales from daily category summaries.
                </small>
              </div>
            </div>

            <div className="table-responsive">
              <table className="table table-hover table-sm align-middle mb-0" style={{ fontSize: '0.83rem' }}>
                <thead className="table-light">
                  <tr>
                    <th className="ps-3">Category</th>
                    <th className="text-center">UOM</th>
                    <th className="text-end">Price Divisor</th>
                    <th className="text-end">Target Sales (₱)</th>
                    <th className="text-end">Actual Net Sales (₱)</th>
                    <th className="text-end">Sales Variance (₱)</th>
                    <th className="text-center">Sales Achv %</th>
                    <th className="text-end">Target Qty</th>
                    <th className="text-end">Actual Qty</th>
                    <th className="text-end">Qty Variance</th>
                    <th className="text-center pe-3">Qty Achv %</th>
                  </tr>
                </thead>
                <tbody>
                  {consolidatedCategoryAnalytics.map((cat) => {
                    const actualSalesVal =
                      analyticsSalesMetric === 'gross' ? cat.actualGrossSales : cat.actualNetSales;
                    const salesVar = actualSalesVal - cat.targetSales;
                    const salesAchv = cat.targetSales > 0 ? (actualSalesVal / cat.targetSales) * 100 : 0;
                    const qtyVar = cat.actualQty - cat.targetQty;
                    const qtyAchv = cat.targetQty > 0 ? (cat.actualQty / cat.targetQty) * 100 : 0;

                    return (
                      <tr key={cat.categoryCode}>
                        <td className="ps-3 fw-bold">{cat.categoryName}</td>
                        <td className="text-center">
                          <span className="badge text-bg-light border text-secondary">{cat.qtyUom}</span>
                        </td>
                        <td className="text-end">₱{formatMoney(cat.unitPriceDivisor)}</td>
                        <td className="text-end fw-semibold">₱{formatMoney(cat.targetSales)}</td>
                        <td className="text-end fw-bold text-primary">₱{formatMoney(actualSalesVal)}</td>
                        <td
                          className={`text-end fw-semibold ${
                            salesVar >= 0 ? 'text-success' : 'text-danger'
                          }`}
                        >
                          {salesVar >= 0 ? '+' : ''}₱{formatMoney(salesVar)}
                        </td>
                        <td className="text-center" style={{ minWidth: 120 }}>
                          <div className="d-flex align-items-center gap-2 justify-content-center">
                            <div className="progress flex-grow-1" style={{ height: 6 }}>
                              <div
                                className={`progress-bar ${
                                  salesAchv >= 100
                                    ? 'bg-success'
                                    : salesAchv >= 80
                                      ? 'bg-warning'
                                      : 'bg-danger'
                                }`}
                                style={{ width: `${Math.min(100, salesAchv)}%` }}
                              />
                            </div>
                            <span className="small fw-semibold">{salesAchv.toFixed(1)}%</span>
                          </div>
                        </td>
                        <td className="text-end fw-semibold">{formatQty(cat.targetQty, 0)}</td>
                        <td className="text-end fw-bold">{formatQty(cat.actualQty, 0)}</td>
                        <td
                          className={`text-end fw-semibold ${
                            qtyVar >= 0 ? 'text-success' : 'text-danger'
                          }`}
                        >
                          {qtyVar >= 0 ? '+' : ''}
                          {formatQty(qtyVar, 0)}
                        </td>
                        <td className="text-center pe-3">
                          <span
                            className={`badge ${
                              qtyAchv >= 100
                                ? 'text-bg-success'
                                : qtyAchv >= 80
                                  ? 'text-bg-warning'
                                  : 'text-bg-secondary'
                            }`}
                          >
                            {qtyAchv.toFixed(1)}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Store & Monthly Target vs. Actual + YoY Summary Table */}
          <div className="card border rounded-4 shadow-sm bg-white mb-3">
            <div className="card-header bg-white border-bottom py-3">
              <h5 className="h6 fw-bold mb-0">
                Store &amp; Monthly Target vs. Actual Summary (with YoY Growth &amp; Required Run-Rate)
              </h5>
            </div>
            <div className="table-responsive" style={{ maxHeight: 440 }}>
              <table className="table table-hover table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
                <thead className="table-light sticky-top">
                  <tr>
                    <th className="ps-3">Store</th>
                    <th>Month</th>
                    <th className="text-center">Days (Act/Tgt)</th>
                    <th className="text-end">Target Sales (₱)</th>
                    <th className="text-end">Actual Net Sales (₱)</th>
                    <th className="text-end">Actual Gross (₱)</th>
                    <th className="text-end">Variance (₱)</th>
                    <th className="text-center">Achv %</th>
                    <th className="text-end">Target ADS</th>
                    <th className="text-end">Actual ADS</th>
                    <th className="text-end">Req. Run Rate</th>
                    <th className="text-end">Last Year Net</th>
                    <th className="text-center">YoY %</th>
                    <th className="text-end pe-3">Actual Avg Check</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAnalyticsSummary.map((r, idx) => (
                    <tr key={`${r.LocationName}-${r.TargetMonth}-${idx}`}>
                      <td className="ps-3 fw-semibold">{r.LocationName}</td>
                      <td>{r.MonthName}</td>
                      <td className="text-center">
                        {r.ActualOperatingDays} / {r.TotalOperatingDays}
                      </td>
                      <td className="text-end fw-semibold">₱{formatMoney(r.TargetNetSales)}</td>
                      <td className="text-end fw-bold text-primary">₱{formatMoney(r.ActualNetSales)}</td>
                      <td className="text-end text-secondary">₱{formatMoney(r.ActualGrossSales)}</td>
                      <td
                        className={`text-end fw-semibold ${
                          Number(r.VarianceNetSales) >= 0 ? 'text-success' : 'text-danger'
                        }`}
                      >
                        {Number(r.VarianceNetSales) >= 0 ? '+' : ''}₱{formatMoney(r.VarianceNetSales)}
                      </td>
                      <td className="text-center">
                        <span
                          className={`badge ${
                            Number(r.AchievementPct) >= 100
                              ? 'text-bg-success'
                              : Number(r.AchievementPct) >= 85
                                ? 'text-bg-warning'
                                : 'text-bg-secondary'
                          }`}
                        >
                          {Number(r.AchievementPct || 0).toFixed(1)}%
                        </span>
                      </td>
                      <td className="text-end">₱{formatMoney(r.TargetADS)}</td>
                      <td className="text-end">₱{formatMoney(r.ActualADS)}</td>
                      <td className="text-end text-warning-emphasis fw-medium">
                        ₱{formatMoney(r.RequiredDailyRunRate)}
                      </td>
                      <td className="text-end text-secondary">₱{formatMoney(r.LastYearNetSales)}</td>
                      <td
                        className={`text-center fw-semibold ${
                          Number(r.YoYGrowthPct) >= 0 ? 'text-success' : 'text-danger'
                        }`}
                      >
                        {Number(r.LastYearNetSales) > 0
                          ? `${Number(r.YoYGrowthPct) >= 0 ? '+' : ''}${Number(r.YoYGrowthPct).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="text-end pe-3">₱{formatMoney(r.ActualAvgCheck)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Weekday vs. Weekend/HD Breakdown Table */}
          <div className="card border rounded-4 shadow-sm bg-white mb-4">
            <div className="card-header bg-white border-bottom py-3">
              <h5 className="h6 fw-bold mb-0">
                Weekday vs. Weekend/Holiday (WEEKENDS/HD) Target vs. Actual Breakdown
              </h5>
            </div>
            <div className="table-responsive" style={{ maxHeight: 380 }}>
              <table className="table table-hover table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
                <thead className="table-light sticky-top">
                  <tr>
                    <th className="ps-3">Store</th>
                    <th>Month</th>
                    <th className="text-center">WD Days (Act/Tgt)</th>
                    <th className="text-center">WE/HD Days (Act/Tgt)</th>
                    <th className="text-end">Target Daily (WD)</th>
                    <th className="text-end">Actual Daily (WD)</th>
                    <th className="text-end">Target Daily (WE/HD)</th>
                    <th className="text-end">Actual Daily (WE/HD)</th>
                    <th className="text-center">Planned Split (WD / WE)</th>
                    <th className="text-center pe-3">Actual Split (WD / WE)</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAnalyticsWdWe.map((r, idx) => (
                    <tr key={`wdwe-${r.LocationName}-${r.TargetMonth}-${idx}`}>
                      <td className="ps-3 fw-semibold">{r.LocationName}</td>
                      <td>{r.MonthName}</td>
                      <td className="text-center">
                        {r.ActualWeekdayDays} / {r.TargetWeekdayDays}
                      </td>
                      <td className="text-center">
                        {r.ActualWeekendHdDays} / {r.TargetWeekendHdDays}
                      </td>
                      <td className="text-end">₱{formatMoney(r.TargetDailySalesWeekday)}</td>
                      <td className="text-end fw-semibold text-primary">
                        ₱{formatMoney(r.ActualDailySalesWeekday)}
                      </td>
                      <td className="text-end">₱{formatMoney(r.TargetDailySalesWeekendHd)}</td>
                      <td className="text-end fw-semibold text-primary">
                        ₱{formatMoney(r.ActualDailySalesWeekendHd)}
                      </td>
                      <td className="text-center text-secondary">
                        {formatPct(r.TargetWeekdaySalesPct, 1)} / {formatPct(r.TargetWeekendHdSalesPct, 1)}
                      </td>
                      <td className="text-center pe-3 fw-medium">
                        {formatPct(r.ActualWeekdaySalesPct, 1)} / {formatPct(r.ActualWeekendHdSalesPct, 1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ===================================================================
          TAB 3: CALENDAR & CATEGORY DEFAULTS
          =================================================================== */}
      {activeTab === 'settings' && (
        <div className="row g-3">
          {/* Left Column: Calendar & Holiday Configuration */}
          <div className="col-12 col-lg-6">
            <div className="card border rounded-4 shadow-sm bg-white mb-3">
              <div className="card-header bg-white border-bottom py-3 d-flex align-items-center justify-content-between">
                <div>
                  <h5 className="h6 fw-bold mb-0">
                    <Calendar size={16} className="me-2 text-primary" />
                    {targetYear} Operating Calendar Breakdown (Weekdays vs. Weekends/HD)
                  </h5>
                  <small className="text-secondary">
                    Matches the CALENDAR sheet in the Excel template; weekday holidays automatically shift to WEEKENDS/HD.
                  </small>
                </div>
                <select
                  className="form-select form-select-sm w-auto"
                  value={targetYear}
                  onChange={(e) => setTargetYear(Number(e.target.value))}
                >
                  <option value={2025}>2025</option>
                  <option value={2026}>2026</option>
                  <option value={2027}>2027</option>
                </select>
              </div>

              <div className="table-responsive">
                <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="ps-3">Month</th>
                      <th className="text-center">Total Days</th>
                      <th className="text-center">Weekdays</th>
                      <th className="text-center bg-warning bg-opacity-10">Weekends / HD</th>
                      <th className="text-center pe-3">Holidays on Weekday</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calendarLoading ? (
                      <tr>
                        <td colSpan={5} className="text-center py-4 text-secondary">
                          Loading calendar...
                        </td>
                      </tr>
                    ) : (
                      calendarSummary.map((c) => (
                        <tr key={c.TargetMonth}>
                          <td className="ps-3 fw-semibold">{c.MonthName}</td>
                          <td className="text-center">{c.TotalDays}</td>
                          <td className="text-center fw-semibold">{c.WeekdayDays}</td>
                          <td className="text-center fw-bold bg-warning bg-opacity-10">
                            {c.WeekendHdDays}
                          </td>
                          <td className="text-center pe-3 text-secondary">{c.HolidayWeekdayCount}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Holiday List & Add Holiday Form */}
            <div className="card border rounded-4 shadow-sm bg-white">
              <div className="card-header bg-white border-bottom py-3">
                <h6 className="fw-bold mb-0">Holiday Dates ({targetYear})</h6>
              </div>
              <div className="card-body p-3 border-bottom bg-light">
                <div className="row g-2 align-items-end">
                  <div className="col-12 col-sm-3">
                    <label className="form-label small mb-1">Holiday Date</label>
                    <input
                      type="date"
                      className="form-control form-control-sm"
                      value={newHolidayDate}
                      onChange={(e) => setNewHolidayDate(e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-sm-4">
                    <label className="form-label small mb-1">Holiday Name</label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      placeholder="e.g. National Heroes Day"
                      value={newHolidayName}
                      onChange={(e) => setNewHolidayName(e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-sm-2">
                    <label className="form-label small mb-1">Type</label>
                    <select
                      className="form-select form-select-sm"
                      value={newHolidayType}
                      onChange={(e) => setNewHolidayType(e.target.value)}
                    >
                      <option value="REGULAR">REGULAR</option>
                      <option value="SPECIAL">SPECIAL</option>
                      <option value="COMPANY">COMPANY</option>
                    </select>
                  </div>
                  <div className="col-6 col-sm-3">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary w-100 d-flex align-items-center justify-content-center gap-1"
                      onClick={() => void handleSaveHoliday()}
                    >
                      <Plus size={14} />
                      <span>Add Holiday</span>
                    </button>
                  </div>
                </div>
              </div>
              <div className="table-responsive" style={{ maxHeight: 300 }}>
                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="ps-3">Date</th>
                      <th>Holiday Name</th>
                      <th>Type</th>
                      <th className="text-center pe-3">Counts as Weekend/HD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holidays.map((h) => (
                      <tr key={h.HolidayID}>
                        <td className="ps-3 fw-semibold">{h.HolidayDate}</td>
                        <td>{h.HolidayName}</td>
                        <td>
                          <span className="badge text-bg-light border text-secondary">
                            {h.HolidayType}
                          </span>
                        </td>
                        <td className="text-center pe-3">
                          {h.TreatAsWeekend ? (
                            <span className="badge text-bg-success">Yes</span>
                          ) : (
                            <span className="badge text-bg-secondary">No</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right Column: Target Category Master & POS Item Mapping Rules */}
          <div className="col-12 col-lg-6">
            <div className="card border rounded-4 shadow-sm bg-white mb-3">
              <div className="card-header bg-white border-bottom py-3 d-flex align-items-center justify-content-between">
                <div>
                  <h5 className="h6 fw-bold mb-0">
                    Target Categories, Unit Price Divisors &amp; Default % Mix
                  </h5>
                  <small className="text-secondary">
                    Used to convert Daily Category Sales (₱) into Daily Category Quantity (PCS / BOXES).
                  </small>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-success d-flex align-items-center gap-1"
                  disabled={savingCategories}
                  onClick={() => void handleSaveCategoryMaster()}
                >
                  <Save size={14} />
                  <span>{savingCategories ? 'Saving...' : 'Save Defaults'}</span>
                </button>
              </div>

              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="ps-3">Category Code</th>
                      <th>Display Name</th>
                      <th style={{ width: 95 }}>UOM</th>
                      <th style={{ width: 130 }}>Default Unit Price</th>
                      <th className="pe-3" style={{ width: 130 }}>
                        Default Mix %
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryMaster.map((c, idx) => (
                      <tr key={c.CategoryCode}>
                        <td className="ps-3 fw-semibold">{c.CategoryCode}</td>
                        <td>{c.CategoryName}</td>
                        <td>
                          <input
                            type="text"
                            className="form-control form-control-sm text-center"
                            value={c.QtyUOM}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCategoryMaster((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, QtyUOM: val } : item))
                              );
                            }}
                          />
                        </td>
                        <td>
                          <div className="input-group input-group-sm">
                            <span className="input-group-text">₱</span>
                            <input
                              type="number"
                              step="1"
                              className="form-control text-end"
                              value={c.DefaultUnitPrice}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setCategoryMaster((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, DefaultUnitPrice: val } : item
                                  )
                                );
                              }}
                            />
                          </div>
                        </td>
                        <td className="pe-3">
                          <div className="input-group input-group-sm">
                            <input
                              type="number"
                              step="1"
                              className="form-control text-end"
                              value={Number((c.DefaultMixPct * 100).toFixed(2))}
                              onChange={(e) => {
                                const val = Number(e.target.value) / 100;
                                setCategoryMaster((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, DefaultMixPct: val } : item
                                  )
                                );
                              }}
                            />
                            <span className="input-group-text">%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="table-light">
                    <tr>
                      <td colSpan={4} className="ps-3 fw-bold text-end">
                        Total Default Mix %
                      </td>
                      <td
                        className={`pe-3 text-end fw-bold ${
                          Math.abs(defaultMixSummary.totalPct - 1) < 0.005
                            ? 'text-success'
                            : 'text-danger'
                        }`}
                      >
                        {formatPct(defaultMixSummary.totalPct, 2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Private Per-Area Manager Category % Mix Templates */}
            <div className="card border rounded-4 shadow-sm bg-white mb-3">
              <div className="card-header bg-white border-bottom py-3 d-flex align-items-center justify-content-between gap-2">
                <div>
                  <h5 className="h6 fw-bold mb-0">
                    My Category % Mix Templates (Private)
                  </h5>
                  <small className="text-secondary">
                    Create custom Unit Prices (₱), Weekday %, and Weekend/HD % presets for your stores. Only visible to your account.
                  </small>
                </div>
                {!templateFormOpen && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary d-flex align-items-center gap-1 flex-shrink-0"
                    onClick={openNewTemplateForm}
                  >
                    <Plus size={14} />
                    <span>New Template</span>
                  </button>
                )}
              </div>

              {templateFormOpen && (
                <div className="card-body p-3 border-bottom bg-light">
                  <div className="d-flex flex-wrap align-items-end justify-content-between gap-2 mb-3">
                    <div className="flex-grow-1" style={{ minWidth: 200 }}>
                      <label htmlFor="st-tpl-name" className="form-label small fw-semibold mb-1">
                        {editingTemplateId ? 'Edit Template Name' : 'New Template Name'}
                      </label>
                      <input
                        id="st-tpl-name"
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="e.g. Pastry & Pasta Store, Food Store, Kiosk..."
                        maxLength={100}
                        value={templateNameInput}
                        onChange={(e) => setTemplateNameInput(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                      onClick={() =>
                        setTemplateItemsDraft((prev) =>
                          prev.map((item) => ({
                            ...item,
                            weekendHdMixPct: item.weekdayMixPct,
                          }))
                        )
                      }
                      title="Copy Weekday % values into Weekend/HD %"
                    >
                      <Copy size={13} />
                      <span>Copy WD → WE</span>
                    </button>
                  </div>

                  <div className="table-responsive bg-white border rounded-3 mb-3">
                    <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
                      <thead className="table-light">
                        <tr>
                          <th className="ps-3">Category</th>
                          <th className="text-center" style={{ width: 125 }}>Unit Price (₱)</th>
                          <th className="text-center" style={{ width: 130 }}>Weekday Mix %</th>
                          <th className="text-center pe-3 bg-warning bg-opacity-10" style={{ width: 130 }}>
                            Weekend/HD Mix %
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {templateItemsDraft.map((item, idx) => (
                          <tr key={item.categoryCode}>
                            <td className="ps-3 fw-medium">{item.categoryName}</td>
                            <td>
                              <div className="input-group input-group-sm">
                                <span className="input-group-text">₱</span>
                                <input
                                  type="number"
                                  step="1"
                                  min={0}
                                  className="form-control text-end"
                                  value={item.unitPriceDivisor}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value));
                                    setTemplateItemsDraft((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, unitPriceDivisor: val } : r
                                      )
                                    );
                                  }}
                                />
                              </div>
                            </td>
                            <td>
                              <div className="input-group input-group-sm">
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  max={100}
                                  className="form-control text-end"
                                  value={Number((item.weekdayMixPct * 100).toFixed(2))}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value)) / 100;
                                    setTemplateItemsDraft((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, weekdayMixPct: val } : r
                                      )
                                    );
                                  }}
                                />
                                <span className="input-group-text">%</span>
                              </div>
                            </td>
                            <td className="pe-3 bg-warning bg-opacity-10">
                              <div className="input-group input-group-sm">
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  max={100}
                                  className="form-control text-end"
                                  value={Number((item.weekendHdMixPct * 100).toFixed(2))}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value)) / 100;
                                    setTemplateItemsDraft((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, weekendHdMixPct: val } : r
                                      )
                                    );
                                  }}
                                />
                                <span className="input-group-text">%</span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="table-light">
                        {(() => {
                          const wdSum = templateItemsDraft.reduce((s, r) => s + r.weekdayMixPct, 0);
                          const weSum = templateItemsDraft.reduce((s, r) => s + r.weekendHdMixPct, 0);
                          return (
                            <tr>
                              <td colSpan={2} className="ps-3 fw-bold text-end">Total Mix %</td>
                              <td
                                className={`text-end fw-bold pe-2 ${
                                  Math.abs(wdSum - 1) < 0.005 ? 'text-success' : 'text-danger'
                                }`}
                              >
                                {formatPct(wdSum, 2)}
                              </td>
                              <td
                                className={`text-end fw-bold pe-3 ${
                                  Math.abs(weSum - 1) < 0.005 ? 'text-success' : 'text-danger'
                                }`}
                              >
                                {formatPct(weSum, 2)}
                              </td>
                            </tr>
                          );
                        })()}
                      </tfoot>
                    </table>
                  </div>

                  <div className="d-flex justify-content-end gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      disabled={savingTemplate}
                      onClick={() => {
                        setTemplateFormOpen(false);
                        setEditingTemplateId(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-success d-flex align-items-center gap-1 fw-semibold"
                      disabled={savingTemplate || !templateNameInput.trim()}
                      onClick={() => void handleSaveMixTemplate()}
                    >
                      <Save size={14} />
                      <span>{savingTemplate ? 'Saving...' : 'Save Template'}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="table-responsive">
                <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="ps-3">Template Name</th>
                      <th>Mix % Preview (WD)</th>
                      <th className="text-end pe-3" style={{ width: 130 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mixTemplates.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center py-3 text-secondary small">
                          No private templates yet. Click &ldquo;New Template&rdquo; to create presets for different store types.
                        </td>
                      </tr>
                    ) : (
                      mixTemplates.map((tpl) => (
                        <tr key={tpl.templateId}>
                          <td className="ps-3 fw-semibold">{tpl.templateName}</td>
                          <td className="text-secondary font-monospace small">
                            {formatTemplateMixPreview(tpl)}
                          </td>
                          <td className="text-end pe-3">
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary py-0 px-2"
                                onClick={() => openEditTemplateForm(tpl)}
                                title="Edit template"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger py-0 px-2"
                                disabled={deletingTemplateId === tpl.templateId}
                                onClick={() => void handleDeleteMixTemplate(tpl)}
                                title="Delete template"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* POS dts_object / dts_details Mapping Table */}
            <div className="card border rounded-4 shadow-sm bg-white">
              <div className="card-header bg-white border-bottom py-3">
                <h6 className="fw-bold mb-0">
                  POS Transaction Mapping Rules (dbo.dts_object &amp; dbo.dts_details)
                </h6>
                <small className="text-secondary">
                  Priority-ordered rules connecting MajorGroup, FamilyGroup, and ItemName to Target Categories
                </small>
              </div>
              <div className="table-responsive" style={{ maxHeight: 310 }}>
                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="ps-3">Priority</th>
                      <th>Target Category</th>
                      <th>Match Field</th>
                      <th className="pe-3">Pattern</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryMappings.map((m) => (
                      <tr key={m.MapID}>
                        <td className="ps-3 text-secondary">{m.Priority}</td>
                        <td className="fw-semibold">{m.CategoryCode}</td>
                        <td>
                          <span className="badge text-bg-light border text-secondary">
                            {m.MatchType}
                          </span>
                        </td>
                        <td className="pe-3 font-monospace">{m.MatchValue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
