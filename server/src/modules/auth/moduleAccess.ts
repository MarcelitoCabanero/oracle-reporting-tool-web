import type { NextFunction, Response } from 'express';
import { getPool, sql } from '../../database/db.js';
import type { AuthenticatedRequest } from './auth.middleware.js';
import type { AuthUser } from './token.service.js';

export const DASHBOARD_ROLES = [
  'admin',
  'Executive',
  'Operation Manager',
  'Area Manager',
  'Department',
] as const;

export type DashboardRole = (typeof DASHBOARD_ROLES)[number];

export interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  section: 'Dashboard' | 'Reports' | 'Marketing' | 'Finance' | 'Communications';
  description: string;
}

export const MODULE_CATALOG = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    section: 'Dashboard',
    description: 'Overview landing page and quick actions',
  },
  {
    key: 'finance-insight',
    label: 'Finance Insight',
    section: 'Dashboard',
    description: 'Executive sales velocity and growth analytics',
  },
  {
    key: 'bom',
    label: 'Theoretical BOM',
    section: 'Reports',
    description: 'Multi-level theoretical raw material requirements',
  },
  {
    key: 'system-sales',
    label: 'System Sales',
    section: 'Reports',
    description: 'Consolidated POS sales summary and void reports',
  },
  {
    key: 'sales-target',
    label: 'Sales Target',
    section: 'Reports',
    description: 'Quarterly store quota suggestions and achievement tracking',
  },
  {
    key: 'viber-sales',
    label: 'Viber Sales',
    section: 'Reports',
    description: 'End-of-Day store sales review, verification, and locking',
  },
  {
    key: 'manpower-budget',
    label: 'Manpower Budget',
    section: 'Reports',
    description: 'Wage rate cards, store plantilla, daily man-hours schedule, and CS% monitoring',
  },
  {
    key: 'promotions',
    label: 'Promotions',
    section: 'Marketing',
    description: 'Campaign leaderboard, pin-to-compare, and receipt drilldowns',
  },
  {
    key: 'menu-item',
    label: 'Menu Item',
    section: 'Marketing',
    description: 'SKU-level quantity, revenue, and sales type matrix',
  },
  {
    key: 'rof',
    label: 'ROF',
    section: 'Finance',
    description: 'Remittance of Funds audit and POS journal review',
  },
  {
    key: 'deposit',
    label: 'Deposit Monitoring',
    section: 'Finance',
    description: 'Daily store deposits, deductions, and approval workflow',
  },
  {
    key: 'announcements',
    label: 'Announcements',
    section: 'Communications',
    description: 'Post and manage store-wide or targeted store announcements',
  },
] as const;

export type ModuleKey = (typeof MODULE_CATALOG)[number]['key'];

export const ALL_MODULE_KEYS: readonly ModuleKey[] = MODULE_CATALOG.map((m) => m.key);
const MODULE_KEY_SET = new Set<string>(ALL_MODULE_KEYS);

export function isValidModuleKey(value: unknown): value is ModuleKey {
  return typeof value === 'string' && MODULE_KEY_SET.has(value);
}

export function normalizeCanonicalRole(raw: unknown): DashboardRole | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'area manager') return 'Area Manager';
  if (lower === 'operation manager') return 'Operation Manager';
  if (lower === 'executive') return 'Executive';
  if (lower === 'department') return 'Department';
  if (lower === 'admin') return 'admin';
  return null;
}

export function isAdminUser(user: AuthUser | undefined): boolean {
  return (user?.access ?? '').trim().toLowerCase() === 'admin';
}

export interface StoredModuleRow {
  module_key: string;
  is_allowed: boolean | number;
}

/**
 * Resolves a user's effective allowed module keys from stored rows.
 * - Admins always have all active modules.
 * - Non-admins with no stored rows default to all active modules (zero-disruption rollout).
 * - Non-admins with explicit rows only get modules where is_allowed is truthy.
 */
export function resolveAllowedModules(
  access: string,
  rows: StoredModuleRow[]
): { allowedModules: ModuleKey[]; hasCustomModules: boolean } {
  if (access.trim().toLowerCase() === 'admin') {
    return { allowedModules: [...ALL_MODULE_KEYS], hasCustomModules: false };
  }
  if (rows.length === 0) {
    return { allowedModules: [...ALL_MODULE_KEYS], hasCustomModules: false };
  }

  const allowedSet = new Set<ModuleKey>();
  for (const row of rows) {
    if (Boolean(row.is_allowed) && isValidModuleKey(row.module_key)) {
      allowedSet.add(row.module_key);
    }
  }

  return {
    allowedModules: ALL_MODULE_KEYS.filter((key) => allowedSet.has(key)),
    hasCustomModules: true,
  };
}

let ensureTablePromise: Promise<void> | null = null;

export async function ensureUserModuleAccessTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      const pool = await getPool();
      await pool.request().query(`
        IF OBJECT_ID(N'dbo.user_module_access', N'U') IS NULL
        BEGIN
          CREATE TABLE dbo.user_module_access (
            location_id INT NOT NULL,
            module_key VARCHAR(40) NOT NULL,
            is_allowed BIT NOT NULL CONSTRAINT DF_user_module_access_is_allowed DEFAULT (1),
            updated_by VARCHAR(50) NULL,
            updated_at DATETIME2 NOT NULL CONSTRAINT DF_user_module_access_updated_at DEFAULT (SYSDATETIME()),
            CONSTRAINT PK_user_module_access PRIMARY KEY (location_id, module_key)
          );
        END
      `);
    })().catch((err) => {
      // Allow retry if DB was momentarily unreachable
      ensureTablePromise = null;
      throw err;
    });
  }
  await ensureTablePromise;
}

export async function getUserAllowedModules(user: AuthUser): Promise<ModuleKey[]> {
  if (isAdminUser(user)) {
    return [...ALL_MODULE_KEYS];
  }

  await ensureUserModuleAccessTable();
  const pool = await getPool();
  const result = await pool
    .request()
    .input('locationId', sql.Int, user.locationId)
    .query(`
      SELECT module_key, is_allowed
      FROM dbo.user_module_access
      WHERE location_id = @locationId
    `);

  return resolveAllowedModules(user.access, result.recordset as StoredModuleRow[]).allowedModules;
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  if (!isAdminUser(req.user)) {
    res.status(403).json({ error: 'Admin privileges are required to access this resource.' });
    return;
  }
  next();
}

export function requireModuleAccess(
  moduleKey: ModuleKey,
  resolveModules: (user: AuthUser) => Promise<ModuleKey[]> = getUserAllowedModules
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required. Please log in.' });
      return;
    }
    if (isAdminUser(req.user)) {
      next();
      return;
    }

    try {
      const allowed = await resolveModules(req.user);
      if (!allowed.includes(moduleKey)) {
        res.status(403).json({ error: 'You do not have permission to access this module.' });
        return;
      }
      next();
    } catch (error) {
      console.error(`Module access check failed (${moduleKey}):`, error);
      res.status(500).json({ error: 'Failed to verify module permissions.' });
    }
  };
}
