import { Router } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth/auth.routes.js';
import {
  ALL_MODULE_KEYS,
  DASHBOARD_ROLES,
  MODULE_CATALOG,
  ensureUserModuleAccessTable,
  isValidModuleKey,
  normalizeCanonicalRole,
  requireAdmin,
  resolveAllowedModules,
  type DashboardRole,
  type ModuleKey,
  type StoredModuleRow,
} from '../auth/moduleAccess.js';
import {
  ensurePromoSkuTagsTable,
  fetchPromoSkuTagsByItem,
  parseStoreScope,
} from '../promotions/promoSkuTags.js';

export const adminRouter = Router();

adminRouter.use(requireAuth);
adminRouter.use(requireAdmin);

const DASHBOARD_ROLES_SQL = `'area manager', 'operation manager', 'executive', 'department', 'admin'`;

export const USER_LOCATION_ID_MIN = 100;
export const USER_LOCATION_ID_MAX = 1999; // 2000+ series is reserved for Store access

export function resolveNextUserLocationId(currentMaxInSeries: number | null | undefined): number | null {
  const nextId = currentMaxInSeries == null ? USER_LOCATION_ID_MIN : currentMaxInSeries + 1;
  if (nextId < USER_LOCATION_ID_MIN || nextId > USER_LOCATION_ID_MAX) {
    return null;
  }
  return nextId;
}

export interface AdminStoreRecord {
  locationId: number;
  locationName: string;
  orgLocationRef: string;
  areaManagerId: number | null;
  areaManagerName: string | null;
}

export interface AdminUserRecord {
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

export type ValidationResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseLocationIdParam(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

export function validateCreateUserInput(body: unknown): ValidationResult<{
  locationName: string;
  username: string;
  password: string;
  access: DashboardRole;
  isActive: boolean;
  allowedModules: ModuleKey[] | null;
}> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const locationName = typeof payload.locationName === 'string' ? payload.locationName.trim() : '';
  const username = typeof payload.username === 'string' ? payload.username.trim() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  const access = normalizeCanonicalRole(payload.access);
  const isActive = payload.isActive === undefined ? true : Boolean(payload.isActive);

  if (locationName.length < 1 || locationName.length > 50) {
    return { ok: false, error: 'Display name is required and must be 1–50 characters.' };
  }
  if (username.length < 2 || username.length > 50 || /\s/.test(username)) {
    return { ok: false, error: 'Username must be 2–50 characters with no spaces.' };
  }
  if (password.trim().length === 0 || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `Password must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters and cannot be blank.`,
    };
  }
  if (!access) {
    return { ok: false, error: `Role must be one of: ${DASHBOARD_ROLES.join(', ')}.` };
  }

  let allowedModules: ModuleKey[] | null = null;
  if (payload.allowedModules !== undefined && payload.allowedModules !== null) {
    const parsed = validateModuleSelectionInput({ allowedModules: payload.allowedModules });
    if (!parsed.ok) return parsed;
    allowedModules = parsed.data.allowedModules;
  }

  return {
    ok: true,
    data: { locationName, username, password, access, isActive, allowedModules },
  };
}

export function validateUpdateUserInput(
  body: unknown,
  targetLocationId: number,
  actingAdminLocationId: number
): ValidationResult<{
  locationName: string;
  username: string;
  access: DashboardRole;
  isActive: boolean;
}> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const locationName = typeof payload.locationName === 'string' ? payload.locationName.trim() : '';
  const username = typeof payload.username === 'string' ? payload.username.trim() : '';
  const access = normalizeCanonicalRole(payload.access);
  const isActive = typeof payload.isActive === 'boolean' ? payload.isActive : null;

  if (locationName.length < 1 || locationName.length > 50) {
    return { ok: false, error: 'Display name is required and must be 1–50 characters.' };
  }
  if (username.length < 2 || username.length > 50 || /\s/.test(username)) {
    return { ok: false, error: 'Username must be 2–50 characters with no spaces.' };
  }
  if (!access) {
    return { ok: false, error: `Role must be one of: ${DASHBOARD_ROLES.join(', ')}.` };
  }
  if (isActive === null) {
    return { ok: false, error: 'Active status must be true or false.' };
  }

  if (targetLocationId === actingAdminLocationId) {
    if (!isActive) {
      return { ok: false, error: 'You cannot deactivate your own admin account.' };
    }
    if (access !== 'admin') {
      return { ok: false, error: 'You cannot remove admin privileges from your own account.' };
    }
  }

  return { ok: true, data: { locationName, username, access, isActive } };
}

export function validateResetPasswordInput(body: unknown): ValidationResult<{ newPassword: string }> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const newPassword = typeof payload.newPassword === 'string' ? payload.newPassword : '';
  if (
    newPassword.trim().length === 0 ||
    newPassword.length < PASSWORD_MIN_LENGTH ||
    newPassword.length > PASSWORD_MAX_LENGTH
  ) {
    return {
      ok: false,
      error: `New password must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters and cannot be blank.`,
    };
  }
  return { ok: true, data: { newPassword } };
}

export function validateModuleSelectionInput(
  body: unknown
): ValidationResult<{ allowedModules: ModuleKey[] | null }> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (payload.allowedModules === null) {
    return { ok: true, data: { allowedModules: null } };
  }
  if (!Array.isArray(payload.allowedModules)) {
    return { ok: false, error: 'allowedModules must be an array of module keys or null.' };
  }

  const deduped = new Set<ModuleKey>();
  for (const item of payload.allowedModules) {
    if (!isValidModuleKey(item)) {
      return { ok: false, error: `Unknown module key: ${String(item)}` };
    }
    deduped.add(item);
  }

  return {
    ok: true,
    data: { allowedModules: ALL_MODULE_KEYS.filter((k) => deduped.has(k)) },
  };
}

export function validateStoreAssignmentInput(
  body: unknown
): ValidationResult<{ storeIds: number[] }> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (!Array.isArray(payload.storeIds)) {
    return { ok: false, error: 'storeIds must be an array of store IDs.' };
  }

  const deduped = new Set<number>();
  for (const raw of payload.storeIds) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      return { ok: false, error: `Invalid store ID: ${String(raw)}` };
    }
    deduped.add(id);
  }

  return { ok: true, data: { storeIds: Array.from(deduped).sort((a, b) => a - b) } };
}

let ensureAreaManagerColumnPromise: Promise<void> | null = null;

async function ensureAreaManagerColumn(): Promise<void> {
  if (!ensureAreaManagerColumnPromise) {
    ensureAreaManagerColumnPromise = (async () => {
      const pool = await getPool();
      await pool.request().query(`
        IF COL_LENGTH('dbo.dts_location', 'AreaManagerID') IS NULL
        BEGIN
          ALTER TABLE dbo.dts_location ADD AreaManagerID INT NULL;
        END
      `);
    })().catch((err) => {
      ensureAreaManagerColumnPromise = null;
      throw err;
    });
  }
  await ensureAreaManagerColumnPromise;
}

async function fetchActiveStores(pool: sql.ConnectionPool): Promise<AdminStoreRecord[]> {
  const result = await pool.request().query(`
    SELECT
      s.LOCATIONID,
      s.LOCATIONNAME,
      s.ORGLOCATIONREF,
      s.AreaManagerID,
      am.LOCATIONNAME AS AreaManagerName
    FROM dbo.dts_location s
    LEFT JOIN dbo.dts_location am
      ON am.LOCATIONID = s.AreaManagerID
     AND LOWER(LTRIM(RTRIM(ISNULL(am.access, '')))) = 'area manager'
    WHERE s.IsActive = 1 AND s.access = 'Store'
    ORDER BY s.LOCATIONNAME ASC
  `);

  return (
    result.recordset as Array<{
      LOCATIONID: number;
      LOCATIONNAME: string;
      ORGLOCATIONREF: string;
      AreaManagerID: number | null;
      AreaManagerName: string | null;
    }>
  ).map((row) => ({
    locationId: Number(row.LOCATIONID),
    locationName: String(row.LOCATIONNAME ?? '').trim(),
    orgLocationRef: String(row.ORGLOCATIONREF ?? '').trim(),
    areaManagerId: row.AreaManagerID == null ? null : Number(row.AreaManagerID),
    areaManagerName: row.AreaManagerName ? String(row.AreaManagerName).trim() : null,
  }));
}

async function persistUserModuleAccess(
  tx: sql.Transaction,
  locationId: number,
  allowedModules: ModuleKey[] | null,
  updatedBy: string
): Promise<void> {
  await tx
    .request()
    .input('locationId', sql.Int, locationId)
    .query(`DELETE FROM dbo.user_module_access WHERE location_id = @locationId`);

  if (allowedModules === null) {
    return;
  }

  const allowedSet = new Set<ModuleKey>(allowedModules);
  for (const moduleKey of ALL_MODULE_KEYS) {
    await tx
      .request()
      .input('locationId', sql.Int, locationId)
      .input('moduleKey', sql.VarChar(40), moduleKey)
      .input('isAllowed', sql.Bit, allowedSet.has(moduleKey) ? 1 : 0)
      .input('updatedBy', sql.VarChar(50), updatedBy.slice(0, 50))
      .query(`
        INSERT INTO dbo.user_module_access (location_id, module_key, is_allowed, updated_by, updated_at)
        VALUES (@locationId, @moduleKey, @isAllowed, @updatedBy, SYSDATETIME())
      `);
  }
}

adminRouter.get('/users', async (_req: AuthenticatedRequest, res) => {
  try {
    await Promise.all([ensureUserModuleAccessTable(), ensureAreaManagerColumn()]);
    const pool = await getPool();

    const [usersResult, accessResult, stores] = await Promise.all([
      pool.request().query(`
        SELECT LOCATIONID, LOCATIONNAME, ORGLOCATIONREF, username, access, IsActive
        FROM dbo.dts_location
        WHERE LOWER(LTRIM(RTRIM(ISNULL(access, '')))) IN (${DASHBOARD_ROLES_SQL})
        ORDER BY IsActive DESC, LOCATIONNAME ASC, username ASC
      `),
      pool.request().query(`
        SELECT location_id, module_key, is_allowed, updated_at
        FROM dbo.user_module_access
      `),
      fetchActiveStores(pool),
    ]);

    const storeCountsByManager = new Map<number, number>();
    for (const store of stores) {
      if (store.areaManagerId != null) {
        storeCountsByManager.set(
          store.areaManagerId,
          (storeCountsByManager.get(store.areaManagerId) ?? 0) + 1
        );
      }
    }

    const accessByLocation = new Map<number, { rows: StoredModuleRow[]; latestUpdatedAt: string | null }>();
    for (const row of accessResult.recordset as Array<{
      location_id: number;
      module_key: string;
      is_allowed: boolean | number;
      updated_at: Date | string | null;
    }>) {
      let entry = accessByLocation.get(row.location_id);
      if (!entry) {
        entry = { rows: [], latestUpdatedAt: null };
        accessByLocation.set(row.location_id, entry);
      }
      entry.rows.push({ module_key: row.module_key, is_allowed: row.is_allowed });
      if (row.updated_at) {
        const iso = row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at);
        if (!entry.latestUpdatedAt || iso > entry.latestUpdatedAt) {
          entry.latestUpdatedAt = iso;
        }
      }
    }

    const users: AdminUserRecord[] = [];
    for (const row of usersResult.recordset as Array<{
      LOCATIONID: number;
      LOCATIONNAME: string;
      ORGLOCATIONREF: string;
      username: string | null;
      access: string | null;
      IsActive: boolean | number;
    }>) {
      const canonicalRole = normalizeCanonicalRole(row.access);
      if (!canonicalRole) continue;
      const accessEntry = accessByLocation.get(row.LOCATIONID);
      const resolved = resolveAllowedModules(canonicalRole, accessEntry?.rows ?? []);

      users.push({
        locationId: Number(row.LOCATIONID),
        locationName: String(row.LOCATIONNAME ?? '').trim(),
        orgLocationRef: String(row.ORGLOCATIONREF ?? '').trim(),
        username: String(row.username ?? '').trim(),
        access: canonicalRole,
        isActive: Boolean(row.IsActive),
        hasCustomModules: resolved.hasCustomModules,
        allowedModules: resolved.allowedModules,
        modulesUpdatedAt: accessEntry?.latestUpdatedAt ?? null,
        assignedStoreCount:
          canonicalRole === 'Area Manager' ? (storeCountsByManager.get(Number(row.LOCATIONID)) ?? 0) : 0,
      });
    }

    res.json({
      modules: MODULE_CATALOG,
      roles: DASHBOARD_ROLES,
      users,
      stores,
    });
  } catch (error) {
    console.error('Admin list users error:', error);
    res.status(500).json({ error: 'Failed to load user directory.' });
  }
});

adminRouter.post('/users', async (req: AuthenticatedRequest, res) => {
  const validation = validateCreateUserInput(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const { locationName, username, password, access, isActive, allowedModules } = validation.data;
  const actingAdmin = req.user!.username;

  try {
    await ensureUserModuleAccessTable();
    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();

    try {
      const dupCheck = await tx
        .request()
        .input('username', sql.VarChar(50), username)
        .query(`
          SELECT TOP 1 LOCATIONID
          FROM dbo.dts_location WITH (UPDLOCK, HOLDLOCK)
          WHERE LOWER(LTRIM(RTRIM(ISNULL(username, '')))) = LOWER(@username)
        `);

      if (dupCheck.recordset.length > 0) {
        await tx.rollback();
        res.status(409).json({ error: `Username "${username}" is already in use.` });
        return;
      }

      const idResult = await tx
        .request()
        .input('minId', sql.Int, USER_LOCATION_ID_MIN)
        .input('maxId', sql.Int, USER_LOCATION_ID_MAX)
        .query(`
          SELECT MAX(LOCATIONID) AS maxId
          FROM dbo.dts_location WITH (UPDLOCK, HOLDLOCK)
          WHERE LOCATIONID >= @minId AND LOCATIONID <= @maxId
        `);
      const rawMax = idResult.recordset[0]?.maxId;
      const nextId = resolveNextUserLocationId(rawMax == null ? null : Number(rawMax));
      if (nextId === null) {
        await tx.rollback();
        res.status(409).json({
          error: `No available user LOCATIONID remaining in the ${USER_LOCATION_ID_MIN}–${USER_LOCATION_ID_MAX} series.`,
        });
        return;
      }
      const orgRef = `USR-${nextId}`;

      await tx
        .request()
        .input('locationId', sql.Int, nextId)
        .input('locationName', sql.VarChar(50), locationName)
        .input('orgLocationRef', sql.VarChar(50), orgRef)
        .input('username', sql.VarChar(50), username)
        .input('password', sql.VarChar(50), password)
        .input('access', sql.VarChar(50), access)
        .input('isActive', sql.Bit, isActive ? 1 : 0)
        .query(`
          INSERT INTO dbo.dts_location (LOCATIONID, LOCATIONNAME, ORGLOCATIONREF, username, password, access, IsActive)
          VALUES (@locationId, @locationName, @orgLocationRef, @username, @password, @access, @isActive)
        `);

      const effectiveCustom = access !== 'admin' && allowedModules !== null ? allowedModules : null;
      if (effectiveCustom !== null) {
        await persistUserModuleAccess(tx, nextId, effectiveCustom, actingAdmin);
      }

      await tx.commit();

      const resolved = resolveAllowedModules(
        access,
        effectiveCustom !== null
          ? ALL_MODULE_KEYS.map((k) => ({ module_key: k, is_allowed: effectiveCustom.includes(k) }))
          : []
      );

      res.status(201).json({
        message: 'User created successfully.',
        user: {
          locationId: nextId,
          locationName,
          orgLocationRef: orgRef,
          username,
          access,
          isActive,
          hasCustomModules: resolved.hasCustomModules,
          allowedModules: resolved.allowedModules,
          modulesUpdatedAt: effectiveCustom !== null ? new Date().toISOString() : null,
          assignedStoreCount: 0,
        } satisfies AdminUserRecord,
      });
    } catch (innerError) {
      await tx.rollback().catch(() => {});
      throw innerError;
    }
  } catch (error) {
    console.error('Admin create user error:', error);
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

adminRouter.patch('/users/:locationId', async (req: AuthenticatedRequest, res) => {
  const targetId = parseLocationIdParam(req.params.locationId);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const validation = validateUpdateUserInput(req.body, targetId, req.user!.locationId);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const { locationName, username, access, isActive } = validation.data;

  try {
    await Promise.all([ensureUserModuleAccessTable(), ensureAreaManagerColumn()]);
    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();

    try {
      const existing = await tx
        .request()
        .input('locationId', sql.Int, targetId)
        .query(`
          SELECT TOP 1 LOCATIONID, ORGLOCATIONREF, access
          FROM dbo.dts_location
          WHERE LOCATIONID = @locationId
            AND LOWER(LTRIM(RTRIM(ISNULL(access, '')))) IN (${DASHBOARD_ROLES_SQL})
        `);

      if (existing.recordset.length === 0) {
        await tx.rollback();
        res.status(404).json({ error: 'Dashboard user not found.' });
        return;
      }

      const previousRole = normalizeCanonicalRole(existing.recordset[0].access);

      const dupCheck = await tx
        .request()
        .input('username', sql.VarChar(50), username)
        .input('locationId', sql.Int, targetId)
        .query(`
          SELECT TOP 1 LOCATIONID
          FROM dbo.dts_location
          WHERE LOWER(LTRIM(RTRIM(ISNULL(username, '')))) = LOWER(@username)
            AND LOCATIONID <> @locationId
        `);

      if (dupCheck.recordset.length > 0) {
        await tx.rollback();
        res.status(409).json({ error: `Username "${username}" is already in use.` });
        return;
      }

      await tx
        .request()
        .input('locationId', sql.Int, targetId)
        .input('locationName', sql.VarChar(50), locationName)
        .input('username', sql.VarChar(50), username)
        .input('access', sql.VarChar(50), access)
        .input('isActive', sql.Bit, isActive ? 1 : 0)
        .query(`
          UPDATE dbo.dts_location
          SET LOCATIONNAME = @locationName,
              username = @username,
              access = @access,
              IsActive = @isActive
          WHERE LOCATIONID = @locationId
        `);

      if (access === 'admin') {
        await tx
          .request()
          .input('locationId', sql.Int, targetId)
          .query(`DELETE FROM dbo.user_module_access WHERE location_id = @locationId`);
      }

      // If demoted/changed away from Area Manager, clear orphaned AreaManagerID references on stores
      if (previousRole === 'Area Manager' && access !== 'Area Manager') {
        await tx
          .request()
          .input('areaManagerId', sql.Int, targetId)
          .query(`
            UPDATE dbo.dts_location
            SET AreaManagerID = NULL
            WHERE access = 'Store' AND AreaManagerID = @areaManagerId
          `);
      }

      const accessRowsResult = await tx
        .request()
        .input('locationId', sql.Int, targetId)
        .query(`
          SELECT module_key, is_allowed, updated_at
          FROM dbo.user_module_access
          WHERE location_id = @locationId
        `);

      const storeCountResult = await tx
        .request()
        .input('areaManagerId', sql.Int, targetId)
        .query(`
          SELECT COUNT(*) AS cnt
          FROM dbo.dts_location
          WHERE IsActive = 1 AND access = 'Store' AND AreaManagerID = @areaManagerId
        `);

      await tx.commit();

      const rows = accessRowsResult.recordset as Array<{
        module_key: string;
        is_allowed: boolean | number;
        updated_at: Date | string | null;
      }>;
      const resolved = resolveAllowedModules(access, rows);
      const latestUpdatedAt = rows.reduce<string | null>((acc, row) => {
        if (!row.updated_at) return acc;
        const iso = row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at);
        return !acc || iso > acc ? iso : acc;
      }, null);

      res.json({
        message: 'User updated successfully.',
        user: {
          locationId: targetId,
          locationName,
          orgLocationRef: String(existing.recordset[0].ORGLOCATIONREF ?? '').trim(),
          username,
          access,
          isActive,
          hasCustomModules: resolved.hasCustomModules,
          allowedModules: resolved.allowedModules,
          modulesUpdatedAt: latestUpdatedAt,
          assignedStoreCount:
            access === 'Area Manager' ? Number(storeCountResult.recordset[0]?.cnt ?? 0) : 0,
        } satisfies AdminUserRecord,
      });
    } catch (innerError) {
      await tx.rollback().catch(() => {});
      throw innerError;
    }
  } catch (error) {
    console.error('Admin update user error:', error);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

adminRouter.post('/users/:locationId/reset-password', async (req: AuthenticatedRequest, res) => {
  const targetId = parseLocationIdParam(req.params.locationId);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const validation = validateResetPasswordInput(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('locationId', sql.Int, targetId)
      .input('newPassword', sql.VarChar(50), validation.data.newPassword)
      .query(`
        UPDATE dbo.dts_location
        SET password = @newPassword
        WHERE LOCATIONID = @locationId
          AND LOWER(LTRIM(RTRIM(ISNULL(access, '')))) IN (${DASHBOARD_ROLES_SQL})
      `);

    if ((result.rowsAffected[0] ?? 0) < 1) {
      res.status(404).json({ error: 'Dashboard user not found.' });
      return;
    }

    res.json({ message: 'Password reset successfully.' });
  } catch (error) {
    console.error('Admin reset password error:', error);
    res.status(500).json({ error: 'Failed to reset user password.' });
  }
});

adminRouter.put('/users/:locationId/modules', async (req: AuthenticatedRequest, res) => {
  const targetId = parseLocationIdParam(req.params.locationId);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const validation = validateModuleSelectionInput(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  try {
    await ensureUserModuleAccessTable();
    const pool = await getPool();

    const userResult = await pool
      .request()
      .input('locationId', sql.Int, targetId)
      .query(`
        SELECT TOP 1 LOCATIONID, access
        FROM dbo.dts_location
        WHERE LOCATIONID = @locationId
          AND LOWER(LTRIM(RTRIM(ISNULL(access, '')))) IN (${DASHBOARD_ROLES_SQL})
      `);

    if (userResult.recordset.length === 0) {
      res.status(404).json({ error: 'Dashboard user not found.' });
      return;
    }

    const canonicalRole = normalizeCanonicalRole(userResult.recordset[0].access);
    if (canonicalRole === 'admin') {
      res.status(400).json({ error: 'Admin accounts always have full access to all modules.' });
      return;
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await persistUserModuleAccess(tx, targetId, validation.data.allowedModules, req.user!.username);
      await tx.commit();
    } catch (innerError) {
      await tx.rollback().catch(() => {});
      throw innerError;
    }

    const hasCustomModules = validation.data.allowedModules !== null;
    const allowedModules = validation.data.allowedModules ?? [...ALL_MODULE_KEYS];

    res.json({
      message: hasCustomModules ? 'Module access updated.' : 'Module access reset to default.',
      locationId: targetId,
      hasCustomModules,
      allowedModules,
      modulesUpdatedAt: hasCustomModules ? new Date().toISOString() : null,
    });
  } catch (error) {
    console.error('Admin update module access error:', error);
    res.status(500).json({ error: 'Failed to update module access.' });
  }
});

adminRouter.put('/users/:locationId/stores', async (req: AuthenticatedRequest, res) => {
  const targetId = parseLocationIdParam(req.params.locationId);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const validation = validateStoreAssignmentInput(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const { storeIds } = validation.data;

  try {
    await ensureAreaManagerColumn();
    const pool = await getPool();

    const userResult = await pool
      .request()
      .input('locationId', sql.Int, targetId)
      .query(`
        SELECT TOP 1 LOCATIONID, access
        FROM dbo.dts_location
        WHERE LOCATIONID = @locationId
          AND LOWER(LTRIM(RTRIM(ISNULL(access, '')))) IN (${DASHBOARD_ROLES_SQL})
      `);

    if (userResult.recordset.length === 0) {
      res.status(404).json({ error: 'Dashboard user not found.' });
      return;
    }

    const canonicalRole = normalizeCanonicalRole(userResult.recordset[0].access);
    if (canonicalRole !== 'Area Manager') {
      res.status(400).json({ error: 'Store assignments apply only to Area Manager accounts.' });
      return;
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      if (storeIds.length > 0) {
        const checkReq = tx.request();
        const checkParams = storeIds.map((id, i) => {
          checkReq.input(`storeId${i}`, sql.Int, id);
          return `@storeId${i}`;
        });
        const foundResult = await checkReq.query(`
          SELECT LOCATIONID
          FROM dbo.dts_location
          WHERE IsActive = 1 AND access = 'Store' AND LOCATIONID IN (${checkParams.join(',')})
        `);
        if (foundResult.recordset.length !== storeIds.length) {
          await tx.rollback();
          res.status(400).json({ error: 'One or more selected stores are invalid or inactive.' });
          return;
        }
      }

      // Clear previous stores owned by this Area Manager
      await tx
        .request()
        .input('areaManagerId', sql.Int, targetId)
        .query(`
          UPDATE dbo.dts_location
          SET AreaManagerID = NULL
          WHERE IsActive = 1 AND access = 'Store' AND AreaManagerID = @areaManagerId
        `);

      // Assign selected stores to this Area Manager (cleanly reassigning if previously owned by another AM)
      if (storeIds.length > 0) {
        const assignReq = tx.request().input('areaManagerId', sql.Int, targetId);
        const assignParams = storeIds.map((id, i) => {
          assignReq.input(`storeId${i}`, sql.Int, id);
          return `@storeId${i}`;
        });
        await assignReq.query(`
          UPDATE dbo.dts_location
          SET AreaManagerID = @areaManagerId
          WHERE IsActive = 1 AND access = 'Store' AND LOCATIONID IN (${assignParams.join(',')})
        `);
      }

      await tx.commit();
    } catch (innerError) {
      await tx.rollback().catch(() => {});
      throw innerError;
    }

    const stores = await fetchActiveStores(pool);
    res.json({
      message: `Assigned ${storeIds.length} store${storeIds.length === 1 ? '' : 's'} to Area Manager.`,
      locationId: targetId,
      storeIds,
      stores,
    });
  } catch (error) {
    console.error('Admin update store assignments error:', error);
    res.status(500).json({ error: 'Failed to update store assignments.' });
  }
});

// ============================================================================
// PROMO SKU TAGS SETTINGS (dbo.tbl_promo_sku_tags — Campaign-Run Mappings)
// ============================================================================

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function fetchPromoCatalogWithCampaignTags(pool: sql.ConnectionPool) {
  await ensurePromoSkuTagsTable(pool);

  const colRes = await pool.request().query(`
    SELECT COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo'
      AND TABLE_NAME = 'dts_object'
  `);
  const cols = new Map<string, string>();
  for (const row of colRes.recordset) {
    const name = String(row.COLUMN_NAME ?? '');
    cols.set(name.toUpperCase(), name);
  }

  const itemNumCol =
    cols.get('ITEMNUMBER') ??
    cols.get('OBJECTNUMBER') ??
    cols.get('ITEMCODE') ??
    cols.get('ITEM_NUMBER') ??
    'itemnumber';
  const itemNameCol =
    cols.get('ITEMNAME') ??
    cols.get('OBJECTNAME') ??
    cols.get('NAME') ??
    cols.get('DESCRIPTION') ??
    cols.get('ITEM_NAME') ??
    'itemname';
  const majorCol =
    cols.get('MAJORGROUP') ??
    cols.get('MAJORGROUPNAME') ??
    cols.get('MAJOR_GROUP') ??
    'majorgroup';
  const familyCol =
    cols.get('FAMILYGROUP') ??
    cols.get('FAMILYGROUPNAME') ??
    cols.get('FAMILY_GROUP') ??
    null;
  const familySelect = familyCol ? `[${familyCol}] AS familyGroup` : `'Promotion' AS familyGroup`;

  const [catalogRes, tagsByItem] = await Promise.all([
    pool.request().query(`
      SELECT DISTINCT
        CAST([${itemNumCol}] AS VARCHAR(50)) AS itemNumber,
        [${itemNameCol}] AS itemName,
        [${majorCol}] AS majorGroup,
        ${familySelect}
      FROM dbo.dts_object
      WHERE [${majorCol}] = 'Promotion'
      ORDER BY [${itemNameCol}] ASC
    `),
    fetchPromoSkuTagsByItem(pool),
  ]);

  const seen = new Set<string>();
  const items = catalogRes.recordset
    .map((r) => {
      const itemNumber = String(r.itemNumber ?? '').trim();
      const campaigns = tagsByItem.get(itemNumber) ?? [];
      if (itemNumber) seen.add(itemNumber);
      return {
        itemNumber,
        itemName: String(r.itemName ?? '').trim(),
        majorGroup: String(r.majorGroup ?? 'Promotion').trim(),
        familyGroup: String(r.familyGroup ?? 'Promotion').trim(),
        isGeneric: campaigns.length > 0,
        campaigns,
        inCatalog: true,
      };
    })
    .filter((i) => i.itemNumber);

  // Include any tagged ItemNumber not currently found in dts_object so it remains editable
  for (const [code, campaigns] of tagsByItem.entries()) {
    if (!seen.has(code)) {
      items.push({
        itemNumber: code,
        itemName: `Promo #${code}`,
        majorGroup: 'Promotion',
        familyGroup: 'Promotion',
        isGeneric: campaigns.length > 0,
        campaigns,
        inCatalog: false,
      });
    }
  }

  return items;
}

function validateCampaignTagPayload(body: unknown): ValidationResult<{
  itemNumber: string;
  campaignName: string;
  dateFrom: string | null;
  dateTo: string | null;
  storeScope: string;
  notes: string;
}> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const itemNumber = typeof payload.itemNumber === 'string' ? payload.itemNumber.trim() : '';
  const campaignName = typeof payload.campaignName === 'string' ? payload.campaignName.trim() : '';
  const rawFrom = typeof payload.dateFrom === 'string' ? payload.dateFrom.trim() : '';
  const rawTo = typeof payload.dateTo === 'string' ? payload.dateTo.trim() : '';
  const notes = typeof payload.notes === 'string' ? payload.notes.trim() : '';

  if (!itemNumber || itemNumber.length > 50) {
    return { ok: false, error: 'POS Item Number (1–50 characters) is required.' };
  }
  if (!campaignName || campaignName.length > 150) {
    return { ok: false, error: 'Specific Campaign / Promo Name (1–150 characters) is required.' };
  }
  if (rawFrom && !ISO_DATE_ONLY_RE.test(rawFrom)) {
    return { ok: false, error: 'Date From must be YYYY-MM-DD or left blank.' };
  }
  if (rawTo && !ISO_DATE_ONLY_RE.test(rawTo)) {
    return { ok: false, error: 'Date To must be YYYY-MM-DD or left blank.' };
  }
  if ((rawFrom && !rawTo) || (!rawFrom && rawTo)) {
    return { ok: false, error: 'Provide both Date From and Date To, or leave both blank.' };
  }
  if (rawFrom && rawTo && rawTo < rawFrom) {
    return { ok: false, error: 'Date To cannot be earlier than Date From.' };
  }
  if (notes.length > 500) {
    return { ok: false, error: 'Notes must be 500 characters or fewer.' };
  }

  const parsedScope = parseStoreScope(
    Array.isArray(payload.storeNames) ? payload.storeNames : payload.storeScope
  );
  if (parsedScope.storeScope.length > 1000) {
    return { ok: false, error: 'Selected store list exceeds maximum length (1000 chars).' };
  }

  return {
    ok: true,
    data: {
      itemNumber,
      campaignName,
      dateFrom: rawFrom || null,
      dateTo: rawTo || null,
      storeScope: parsedScope.storeScope,
      notes,
    },
  };
}

/**
 * GET /api/admin/promo-sku-tags
 * Returns all Promotion catalog items with their mapped campaign runs + active store list.
 */
adminRouter.get('/promo-sku-tags', async (_req: AuthenticatedRequest, res) => {
  try {
    const pool = await getPool();
    const [items, stores] = await Promise.all([
      fetchPromoCatalogWithCampaignTags(pool),
      fetchActiveStores(pool),
    ]);
    res.json({
      items,
      stores: stores.map((s) => ({
        LOCATIONID: s.locationId,
        LOCATIONNAME: s.locationName,
        ORGLOCATIONREF: s.orgLocationRef,
      })),
    });
  } catch (error) {
    console.error('Admin fetch promo SKU tags error:', error);
    res.status(500).json({
      error: `Failed to load Promo SKU Tags settings: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/admin/promo-sku-tags
 * Adds a new specific Campaign Run mapping under a generic POS Promo ItemNumber.
 */
adminRouter.post('/promo-sku-tags', async (req: AuthenticatedRequest, res) => {
  const validation = validateCampaignTagPayload(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const { itemNumber, campaignName, dateFrom, dateTo, storeScope, notes } = validation.data;

  try {
    const pool = await getPool();
    await ensurePromoSkuTagsTable(pool);
    const updatedBy = req.user?.username ?? 'admin';

    await pool
      .request()
      .input('itemNumber', sql.VarChar(50), itemNumber)
      .input('campaignName', sql.NVarChar(150), campaignName)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo)
      .input('storeScope', sql.NVarChar(1000), storeScope)
      .input('notes', sql.NVarChar(500), notes)
      .input('updatedBy', sql.VarChar(100), updatedBy)
      .query(`
        INSERT INTO dbo.tbl_promo_sku_tags
          (ItemNumber, CampaignName, DateFrom, DateTo, StoreScope, Notes, IsActive, UpdatedBy, UpdatedAt)
        VALUES
          (@itemNumber, @campaignName, @dateFrom, @dateTo, @storeScope, @notes, 1, @updatedBy, GETDATE());
      `);

    const items = await fetchPromoCatalogWithCampaignTags(pool);
    res.status(201).json({
      message: `Added campaign "${campaignName}" to Promo #${itemNumber}.`,
      items,
    });
  } catch (error) {
    console.error('Admin add promo SKU campaign tag error:', error);
    res.status(500).json({
      error: `Failed to add Promo SKU campaign mapping: ${(error as Error).message}`,
    });
  }
});

/**
 * PUT /api/admin/promo-sku-tags/:tagId
 * Updates an existing Campaign Run mapping by TagID.
 */
adminRouter.put('/promo-sku-tags/:tagId', async (req: AuthenticatedRequest, res) => {
  const tagId = Number(req.params.tagId);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    res.status(400).json({ error: 'Valid numeric TagID is required.' });
    return;
  }

  const validation = validateCampaignTagPayload(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const { itemNumber, campaignName, dateFrom, dateTo, storeScope, notes } = validation.data;

  try {
    const pool = await getPool();
    await ensurePromoSkuTagsTable(pool);
    const updatedBy = req.user?.username ?? 'admin';

    const updateRes = await pool
      .request()
      .input('tagId', sql.Int, tagId)
      .input('itemNumber', sql.VarChar(50), itemNumber)
      .input('campaignName', sql.NVarChar(150), campaignName)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo)
      .input('storeScope', sql.NVarChar(1000), storeScope)
      .input('notes', sql.NVarChar(500), notes)
      .input('updatedBy', sql.VarChar(100), updatedBy)
      .query(`
        UPDATE dbo.tbl_promo_sku_tags
        SET
          ItemNumber = @itemNumber,
          CampaignName = @campaignName,
          DateFrom = @dateFrom,
          DateTo = @dateTo,
          StoreScope = @storeScope,
          Notes = @notes,
          UpdatedBy = @updatedBy,
          UpdatedAt = GETDATE()
        WHERE TagID = @tagId;
      `);

    if ((updateRes.rowsAffected[0] ?? 0) === 0) {
      res.status(404).json({ error: 'Campaign tag entry not found.' });
      return;
    }

    const items = await fetchPromoCatalogWithCampaignTags(pool);
    res.json({
      message: `Updated campaign "${campaignName}" for Promo #${itemNumber}.`,
      items,
    });
  } catch (error) {
    console.error('Admin update promo SKU campaign tag error:', error);
    res.status(500).json({
      error: `Failed to update Promo SKU campaign mapping: ${(error as Error).message}`,
    });
  }
});

/**
 * DELETE /api/admin/promo-sku-tags/:tagId
 * Deletes a Campaign Run mapping by TagID.
 */
adminRouter.delete('/promo-sku-tags/:tagId', async (req: AuthenticatedRequest, res) => {
  const tagId = Number(req.params.tagId);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    res.status(400).json({ error: 'Valid numeric TagID is required.' });
    return;
  }

  try {
    const pool = await getPool();
    await ensurePromoSkuTagsTable(pool);

    await pool
      .request()
      .input('tagId', sql.Int, tagId)
      .query(`DELETE FROM dbo.tbl_promo_sku_tags WHERE TagID = @tagId;`);

    const items = await fetchPromoCatalogWithCampaignTags(pool);
    res.json({
      message: 'Removed campaign mapping.',
      items,
    });
  } catch (error) {
    console.error('Admin delete promo SKU campaign tag error:', error);
    res.status(500).json({
      error: `Failed to remove Promo SKU campaign mapping: ${(error as Error).message}`,
    });
  }
});
