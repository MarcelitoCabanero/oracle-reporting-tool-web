import { Router, type NextFunction, type Response } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  enforceStoreScope,
  isStoreAllowed,
  listScopedStoresHandler,
} from '../auth/storeScope.js';
import { canEditManpowerData } from './manpowerMath.js';
import {
  copyPreviousMonthDailyBudget,
  getDailyBudget,
  getOverview,
  getRateCardsData,
  getStorePlantilla,
  saveDailyBudgetMonth,
  saveRateVersion,
  saveStoreConfig,
  saveStorePlantilla,
  saveWageTier,
  setMonthLockOverride,
  type DailyEntryPayload,
  type DailyRemarkPayload,
  type PlantillaLinePayload,
  type SaveRateVersionInput,
  type SaveStoreConfigInput,
  type SaveTierInput,
} from './manpowerBudget.service.js';

export const manpowerBudgetRouter = Router();

manpowerBudgetRouter.use(requireAuth);
manpowerBudgetRouter.use(enforceStoreScope);

function requireAdminOrAreaManager(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  if (!canEditManpowerData(req.user.access)) {
    res.status(403).json({
      error: 'Only Admin and Area Manager accounts can edit Manpower Budget records.',
    });
    return;
  }
  next();
}

function handleDbError(res: Response, error: unknown, fallbackMessage: string): void {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(fallbackMessage, error);
  if (
    msg.includes('Invalid object name') ||
    msg.includes('Could not find stored procedure')
  ) {
    res.status(503).json({
      error:
        'Manpower Budget database schema is not installed yet. Please run database/010_create_manpower_budget_schema.sql on OracleDB.',
    });
    return;
  }
  if (msg.includes('UQ_manpower_wage_tiers_code')) {
    res.status(409).json({ error: 'A Wage Tier with that code already exists.' });
    return;
  }
  if (msg.includes('UQ_mp_rv_tier_date')) {
    res.status(409).json({
      error: 'A Rate Card version for this tier and effective date already exists.',
    });
    return;
  }
  res.status(500).json({ error: fallbackMessage });
}

function parseYearMonth(rawYear: unknown, rawMonth: unknown): { year: number; month: number } | null {
  const now = new Date();
  const year = rawYear !== undefined ? Number(rawYear) : now.getFullYear();
  const month = rawMonth !== undefined ? Number(rawMonth) : now.getMonth() + 1;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/** GET /api/reports/manpower-budget/stores */
manpowerBudgetRouter.get('/stores', listScopedStoresHandler);

/** GET /api/reports/manpower-budget/overview?year=YYYY&month=MM */
manpowerBudgetRouter.get('/overview', async (req: AuthenticatedRequest, res) => {
  const ym = parseYearMonth(req.query.year, req.query.month);
  if (!ym) {
    res.status(400).json({ error: 'Invalid year or month parameter.' });
    return;
  }
  try {
    const data = await getOverview(ym.year, ym.month, req.allowedStoreNames);
    res.json(data);
  } catch (error) {
    handleDbError(res, error, 'Failed to load Manpower Budget overview.');
  }
});

/** GET /api/reports/manpower-budget/rate-cards */
manpowerBudgetRouter.get('/rate-cards', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await getRateCardsData(req.allowedStoreNames);
    res.json(data);
  } catch (error) {
    handleDbError(res, error, 'Failed to load Rate Cards.');
  }
});

/** POST /api/reports/manpower-budget/rate-cards/tiers (Admin or Area Manager) */
manpowerBudgetRouter.post(
  '/rate-cards/tiers',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<SaveTierInput>;
    if (!body?.tierCode || !body?.tierName) {
      res.status(400).json({ error: 'tierCode and tierName are required.' });
      return;
    }
    try {
      const result = await saveWageTier(
        {
          tierId: body.tierId ?? null,
          tierCode: String(body.tierCode),
          tierName: String(body.tierName),
          description: body.description ?? null,
          isActive: body.isActive !== false,
        },
        req.user!.username
      );
      res.json({ success: true, ...result });
    } catch (error) {
      handleDbError(res, error, 'Failed to save Wage Tier.');
    }
  }
);

/** POST /api/reports/manpower-budget/rate-cards/versions (Admin or Area Manager) */
manpowerBudgetRouter.post(
  '/rate-cards/versions',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<SaveRateVersionInput>;
    if (!body?.tierId || !body?.effectiveFrom || !Array.isArray(body.lines)) {
      res.status(400).json({ error: 'tierId, effectiveFrom, and lines are required.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.effectiveFrom))) {
      res.status(400).json({ error: 'effectiveFrom must be in YYYY-MM-DD format.' });
      return;
    }
    const workingDays = Number(body.workingDaysPerMonth ?? 26);
    const paidHours = Number(body.paidHoursPerDay ?? 8);
    const shiftHours = Number(body.shiftHours ?? 9);
    if (workingDays < 1 || workingDays > 31 || paidHours <= 0 || shiftHours <= 0) {
      res.status(400).json({ error: 'Invalid workingDaysPerMonth, paidHoursPerDay, or shiftHours.' });
      return;
    }

    try {
      const result = await saveRateVersion(
        {
          versionId: body.versionId ?? null,
          tierId: Number(body.tierId),
          effectiveFrom: String(body.effectiveFrom),
          workingDaysPerMonth: workingDays,
          paidHoursPerDay: paidHours,
          shiftHours,
          benefitsPct: Number(body.benefitsPct ?? 0.14),
          agencyScPct: Number(body.agencyScPct ?? 0.1),
          defaultTranspoDaily: Number(body.defaultTranspoDaily ?? 0),
          notes: body.notes ?? null,
          lines: body.lines.map((l) => ({
            positionCode: String(l.positionCode),
            basicRate: Math.max(0, Number(l.basicRate) || 0),
            positionPremium: Math.max(0, Number(l.positionPremium) || 0),
            monthlyAllowance: Math.max(0, Number(l.monthlyAllowance) || 0),
            applyAgencySc: Boolean(l.applyAgencySc),
          })),
        },
        req.user!.username
      );
      res.json({ success: true, ...result });
    } catch (error) {
      handleDbError(res, error, 'Failed to save Rate Card version.');
    }
  }
);

/** PUT /api/reports/manpower-budget/rate-cards/store-config (Admin or Area Manager, store-scoped) */
manpowerBudgetRouter.put(
  '/rate-cards/store-config',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<SaveStoreConfigInput>;
    const locationName = String(body?.locationName ?? '').trim();
    if (!locationName || !body?.tierId) {
      res.status(400).json({ error: 'locationName and tierId are required.' });
      return;
    }
    if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }
    const targetCsPct = Number(body.targetCsPct ?? 0.15);
    if (!Number.isFinite(targetCsPct) || targetCsPct <= 0 || targetCsPct > 1) {
      res.status(400).json({ error: 'targetCsPct must be between 0.01 and 1.00 (e.g. 0.15 for 15%).' });
      return;
    }
    try {
      await saveStoreConfig(
        {
          locationName,
          tierId: Number(body.tierId),
          transpoAllowanceDaily:
            body.transpoAllowanceDaily !== undefined && body.transpoAllowanceDaily !== null
              ? Math.max(0, Number(body.transpoAllowanceDaily))
              : null,
          targetCsPct,
          overrides: Array.isArray(body.overrides) ? body.overrides : undefined,
        },
        req.user!.username
      );
      res.json({ success: true });
    } catch (error) {
      handleDbError(res, error, 'Failed to save store configuration.');
    }
  }
);

/** GET /api/reports/manpower-budget/plantilla?locationName=X&year=YYYY */
manpowerBudgetRouter.get('/plantilla', async (req: AuthenticatedRequest, res) => {
  const locationName = String(req.query.locationName ?? '').trim();
  if (!locationName) {
    res.status(400).json({ error: 'locationName is required.' });
    return;
  }
  if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
    res.status(403).json({ error: 'You do not have access to this store.' });
    return;
  }
  const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    res.status(400).json({ error: 'Invalid year parameter.' });
    return;
  }
  try {
    const data = await getStorePlantilla(locationName, year);
    res.json(data);
  } catch (error) {
    handleDbError(res, error, 'Failed to load store Plantilla.');
  }
});

/** PUT /api/reports/manpower-budget/plantilla (Admin or Area Manager, store-scoped) */
manpowerBudgetRouter.put(
  '/plantilla',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const locationName = String(req.body?.locationName ?? '').trim();
    const rows = req.body?.rows as PlantillaLinePayload[] | undefined;
    if (!locationName || !Array.isArray(rows)) {
      res.status(400).json({ error: 'locationName and rows are required.' });
      return;
    }
    if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }
    try {
      await saveStorePlantilla(locationName, rows, req.user!.username);
      const year = req.body?.year ? Number(req.body.year) : new Date().getFullYear();
      const updated = await getStorePlantilla(locationName, year);
      res.json({ success: true, data: updated });
    } catch (error) {
      handleDbError(res, error, 'Failed to save store Plantilla.');
    }
  }
);

/** GET /api/reports/manpower-budget/daily-budget?locationName=X&year=YYYY&month=MM */
manpowerBudgetRouter.get('/daily-budget', async (req: AuthenticatedRequest, res) => {
  const locationName = String(req.query.locationName ?? '').trim();
  const ym = parseYearMonth(req.query.year, req.query.month);
  if (!locationName || !ym) {
    res.status(400).json({ error: 'locationName, year, and month are required.' });
    return;
  }
  if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
    res.status(403).json({ error: 'You do not have access to this store.' });
    return;
  }
  try {
    const data = await getDailyBudget(locationName, ym.year, ym.month);
    res.json(data);
  } catch (error) {
    handleDbError(res, error, 'Failed to load Daily Man-Hours Budget.');
  }
});

/** PUT /api/reports/manpower-budget/daily-budget (Admin or Area Manager, store-scoped) */
manpowerBudgetRouter.put(
  '/daily-budget',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const locationName = String(req.body?.locationName ?? '').trim();
    const ym = parseYearMonth(req.body?.year, req.body?.month);
    const entries = req.body?.entries as DailyEntryPayload[] | undefined;
    const remarks = (req.body?.remarks as DailyRemarkPayload[] | undefined) ?? [];

    if (!locationName || !ym || !Array.isArray(entries)) {
      res.status(400).json({ error: 'locationName, year, month, and entries are required.' });
      return;
    }
    if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }

    try {
      await saveDailyBudgetMonth(
        locationName,
        ym.year,
        ym.month,
        entries,
        remarks,
        req.user!.username
      );
      const updated = await getDailyBudget(locationName, ym.year, ym.month);
      res.json({ success: true, data: updated });
    } catch (error) {
      handleDbError(res, error, 'Failed to save Daily Man-Hours Budget.');
    }
  }
);

/** POST /api/reports/manpower-budget/daily-budget/copy-previous */
manpowerBudgetRouter.post(
  '/daily-budget/copy-previous',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const locationName = String(req.body?.locationName ?? '').trim();
    const ym = parseYearMonth(req.body?.year, req.body?.month);
    if (!locationName || !ym) {
      res.status(400).json({ error: 'locationName, year, and month are required.' });
      return;
    }
    if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }

    try {
      const copyResult = await copyPreviousMonthDailyBudget(
        locationName,
        ym.year,
        ym.month,
        req.user!.username
      );
      const data = await getDailyBudget(locationName, ym.year, ym.month);
      res.json({ success: true, ...copyResult, data });
    } catch (error) {
      handleDbError(res, error, 'Failed to copy previous month schedule.');
    }
  }
);

/** PUT /api/reports/manpower-budget/daily-budget/lock (Admin or Area Manager, store-scoped) */
manpowerBudgetRouter.put(
  '/daily-budget/lock',
  requireAdminOrAreaManager,
  async (req: AuthenticatedRequest, res) => {
    const locationName = String(req.body?.locationName ?? '').trim();
    const ym = parseYearMonth(req.body?.year, req.body?.month);
    if (!locationName || !ym) {
      res.status(400).json({ error: 'locationName, year, and month are required.' });
      return;
    }
    if (!isStoreAllowed(req.allowedStoreNames, locationName)) {
      res.status(403).json({ error: 'You do not have access to this store.' });
      return;
    }
    const rawLocked = req.body?.isLocked;
    const isLocked =
      rawLocked === null || rawLocked === undefined ? null : Boolean(rawLocked);
    const reason = req.body?.reason ? String(req.body.reason) : null;

    try {
      await setMonthLockOverride(
        locationName,
        ym.year,
        ym.month,
        isLocked,
        reason,
        req.user!.username
      );
      const data = await getDailyBudget(locationName, ym.year, ym.month);
      res.json({ success: true, data });
    } catch (error) {
      handleDbError(res, error, 'Failed to update Desktop month lock.');
    }
  }
);
