import type { NextFunction, Response } from 'express';
import { getPool, sql } from '../../database/db.js';
import type { AuthenticatedRequest } from './auth.middleware.js';
import type { AuthUser } from './token.service.js';

export interface StoreRow {
  LOCATIONID: number;
  LOCATIONNAME: string;
  ORGLOCATIONREF: string;
}

/** Roles that can see every active store. Any other role is limited to assigned stores. */
const ALL_STORE_ROLES = new Set(['operation manager', 'executive', 'admin', 'department']);

const ALL_TOKENS = new Set(['ALL', 'ALL_PENDING']);

export function hasAllStoreAccess(user: AuthUser | undefined): boolean {
  return ALL_STORE_ROLES.has((user?.access ?? '').trim().toLowerCase());
}

/**
 * Stores visible to the user.
 * - Operation Manager / Executive / admin: all active stores.
 * - Area Manager: active stores whose AreaManagerID = the user's LOCATIONID (from the JWT).
 */
export async function getScopedStores(user: AuthUser): Promise<StoreRow[]> {
  const pool = await getPool();
  const request = pool.request();
  let scopeSql = '';
  if (!hasAllStoreAccess(user)) {
    request.input('areaManagerId', sql.Int, user.locationId);
    scopeSql = 'AND AreaManagerID = @areaManagerId';
  }
  const result = await request.query(`
    SELECT DISTINCT LOCATIONID, LOCATIONNAME, ORGLOCATIONREF
    FROM dbo.dts_location
    WHERE IsActive = 1 AND access = 'Store' ${scopeSql}
    ORDER BY LOCATIONNAME ASC
  `);
  return result.recordset as StoreRow[];
}

/** Allowed store names, or null when the user may see all stores. */
export async function getAllowedStoreNames(user: AuthUser): Promise<string[] | null> {
  if (hasAllStoreAccess(user)) return null;
  const stores = await getScopedStores(user);
  return stores.map((s) => String(s.LOCATIONNAME).trim());
}

export function isAllToken(value: unknown): boolean {
  return typeof value === 'string' && ALL_TOKENS.has(value.trim().toUpperCase());
}

export function isStoreAllowed(allowed: string[] | null | undefined, name: string): boolean {
  if (!allowed) return true;
  const target = name.trim().toLowerCase();
  return allowed.some((n) => n.trim().toLowerCase() === target);
}

/**
 * Adds `AND <column> IN (@scopeStore0, ...)` for scoped users.
 * Returns '' for full-access users; returns 'AND 1 = 0' when a scoped user has no stores.
 */
export function allowedStoresSql(
  request: sql.Request,
  allowed: string[] | null | undefined,
  column: string,
): string {
  if (!allowed) return '';
  if (allowed.length === 0) return 'AND 1 = 0';
  const params = allowed.map((name, i) => {
    request.input(`scopeStore${i}`, sql.VarChar(100), name);
    return `@scopeStore${i}`;
  });
  return `AND ${column} IN (${params.join(',')})`;
}

export interface ResolvedLocationFilter {
  /** True when querying all permitted stores (either 'ALL' or empty locationNames) */
  isAllStores: boolean;
  /** True when querying all stores OR 2+ specific stores */
  isMultiStore: boolean;
  /** Specific store names requested (empty when isAllStores is true) */
  selectedLocations: string[];
  /** Canonical display/response label: 'ALL', single store name, or 'N Stores Selected' */
  locationLabel: string;
}

const MAX_SELECTED_STORES = 500;

/**
 * Resolves multi-store (`locationNames: string[]`) or single-store (`locationName: string`)
 * request payloads into a normalized filter descriptor.
 * - `locationNames: []` represents ALL STORES (matching PromotionCatalogMultiSelect).
 * - Returns `null` if neither `locationNames` nor a non-empty `locationName` is supplied.
 */
export function resolveLocationSelection(
  body: Record<string, unknown> | undefined,
): ResolvedLocationFilter | null {
  if (Array.isArray(body?.locationNames)) {
    const seen = new Set<string>();
    const selected: string[] = [];
    for (const raw of body.locationNames) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || isAllToken(trimmed)) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key) && selected.length < MAX_SELECTED_STORES) {
        seen.add(key);
        selected.push(trimmed);
      }
    }

    if (selected.length === 0) {
      return {
        isAllStores: true,
        isMultiStore: true,
        selectedLocations: [],
        locationLabel: 'ALL',
      };
    }

    if (selected.length === 1) {
      return {
        isAllStores: false,
        isMultiStore: false,
        selectedLocations: selected,
        locationLabel: selected[0]!,
      };
    }

    return {
      isAllStores: false,
      isMultiStore: true,
      selectedLocations: selected,
      locationLabel: `${selected.length} Stores Selected`,
    };
  }

  const rawSingle = body?.locationName;
  if (typeof rawSingle === 'string' && rawSingle.trim()) {
    const trimmed = rawSingle.trim();
    if (isAllToken(trimmed)) {
      return {
        isAllStores: true,
        isMultiStore: true,
        selectedLocations: [],
        locationLabel: 'ALL',
      };
    }
    return {
      isAllStores: false,
      isMultiStore: false,
      selectedLocations: [trimmed],
      locationLabel: trimmed,
    };
  }

  return null;
}

/**
 * Adds a parameterized SQL WHERE predicate for ALL / single / multi-store selections,
 * enforcing `allowedStores` RBAC scope as defense-in-depth.
 */
export function applyLocationFilterSql(
  request: sql.Request,
  selection: ResolvedLocationFilter,
  allowedStores: string[] | null | undefined,
  columnExpr: string,
  paramPrefix = 'loc',
): string {
  if (selection.isAllStores) {
    return allowedStoresSql(request, allowedStores, columnExpr);
  }

  const permitted = allowedStores
    ? selection.selectedLocations.filter((loc) => isStoreAllowed(allowedStores, loc))
    : selection.selectedLocations;

  if (permitted.length === 0) {
    return 'AND 1 = 0';
  }

  if (permitted.length === 1) {
    request.input(`${paramPrefix}0`, sql.VarChar(100), permitted[0]!);
    return `AND ${columnExpr} = @${paramPrefix}0`;
  }

  const params = permitted.map((name, i) => {
    request.input(`${paramPrefix}${i}`, sql.VarChar(100), name);
    return `@${paramPrefix}${i}`;
  });
  return `AND ${columnExpr} IN (${params.join(', ')})`;
}

/**
 * Router-level guard (use after requireAuth). Resolves the user's allowed stores onto
 * `req.allowedStoreNames` (undefined = all stores) and rejects requests whose
 * `locationName` or `locationNames` names a store outside that scope. 'ALL' values
 * (or empty `locationNames`) are passed through; handlers that support them must
 * narrow the query with `allowedStoresSql` / `applyLocationFilterSql`.
 */
export async function enforceStoreScope(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  resolveStores: (user: AuthUser) => Promise<StoreRow[]> = getScopedStores,
): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  if (hasAllStoreAccess(user)) {
    next();
    return;
  }

  try {
    const stores = await resolveStores(user);
    req.scopedStores = stores;
    const allowed = stores.map((s) => String(s.LOCATIONNAME).trim());
    req.allowedStoreNames = allowed;

    const raw = (req.body && req.body.locationName) ?? req.query?.locationName;
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'string') {
        res.status(400).json({ error: 'Invalid locationName.' });
        return;
      }
      const trimmed = raw.trim();
      if (trimmed && !isAllToken(trimmed) && !isStoreAllowed(allowed, trimmed)) {
        res.status(403).json({ error: 'You do not have access to this store.' });
        return;
      }
    }

    const rawList = req.body?.locationNames;
    if (rawList !== undefined && rawList !== null) {
      if (!Array.isArray(rawList)) {
        res.status(400).json({ error: 'Invalid locationNames.' });
        return;
      }
      for (const entry of rawList) {
        if (typeof entry !== 'string') {
          res.status(400).json({ error: 'Invalid locationNames entry.' });
          return;
        }
        const trimmed = entry.trim();
        if (trimmed && !isAllToken(trimmed) && !isStoreAllowed(allowed, trimmed)) {
          res.status(403).json({ error: 'You do not have access to one or more selected stores.' });
          return;
        }
      }
    }
    next();
  } catch (error) {
    console.error('Store scope resolution failed:', error);
    res.status(500).json({ error: 'Failed to resolve store access.' });
  }
}

export async function listScopedStoresHandler(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const stores = req.scopedStores ?? (await getScopedStores(req.user!));
    res.json({ stores });
  } catch (error) {
    console.error('Error fetching active stores:', error);
    res.status(500).json({ error: 'Failed to retrieve store locations from database.' });
  }
}
