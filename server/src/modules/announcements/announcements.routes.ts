import { Router } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import { isAdminUser, requireModuleAccess } from '../auth/moduleAccess.js';
import {
  allowedStoresSql,
  enforceStoreScope,
  hasAllStoreAccess,
  isStoreAllowed,
  listScopedStoresHandler,
} from '../auth/storeScope.js';
import type { AuthUser } from '../auth/token.service.js';

export const ANNOUNCEMENT_CATEGORIES = [
  'Announcement',
  'System Update',
  'Policy',
  'Advisory',
  'Maintenance',
  'Promos',
] as const;

export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

const CATEGORY_SET = new Set<string>(ANNOUNCEMENT_CATEGORIES);

const TITLE_MAX_LENGTH = 200;
const VERSION_TAG_MAX_LENGTH = 30;
const MESSAGE_MAX_LENGTH = 20000;

export interface AnnouncementRecord {
  announcementId: number;
  title: string;
  message: string;
  category: string;
  versionTag: string | null;
  isPinned: boolean;
  isActive: boolean;
  locationName: string | null;
  authorName: string;
  authorRole: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  canEdit: boolean;
}

interface RawAnnouncementRow {
  announcement_id: number;
  title: string;
  message: string;
  category: string;
  version_tag: string | null;
  is_pinned: boolean | number;
  is_active: boolean | number;
  location_name: string | null;
  author_name: string;
  author_role: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

export function isValidAnnouncementCategory(value: unknown): value is AnnouncementCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value.trim());
}

export function formatAuthorName(user: AuthUser): string {
  const loc = (user.locationName ?? '').trim();
  const uname = (user.username ?? '').trim();
  if (loc && uname && loc.toLowerCase() !== uname.toLowerCase()) {
    return `${loc} (${uname})`.slice(0, 100);
  }
  return (loc || uname || 'HQ').slice(0, 100);
}

/**
 * Only the original author or an admin may edit, toggle, or delete an announcement.
 * Scoped users (Area Manager) also cannot mutate global (NULL) or out-of-scope store rows.
 */
export function canManageAnnouncement(
  user: AuthUser | undefined,
  row: { authorName: string; locationName: string | null },
  allowedStoreNames?: string[] | null
): boolean {
  if (!user) return false;
  if (isAdminUser(user)) return true;

  const rowAuthor = row.authorName.trim().toLowerCase();
  const formattedAuthor = formatAuthorName(user).trim().toLowerCase();
  const usernameOnly = (user.username ?? '').trim().toLowerCase();
  const isOwner = rowAuthor === formattedAuthor || (usernameOnly.length > 0 && rowAuthor === usernameOnly);
  if (!isOwner) return false;

  if (!hasAllStoreAccess(user)) {
    if (!row.locationName) return false;
    return isStoreAllowed(allowedStoreNames, row.locationName);
  }

  return true;
}

/**
 * Serializes SQL Server DATETIME2 values stored in local wall-clock time (SYSDATETIME())
 * by stripping the trailing 'Z' so the browser does not add an extra UTC offset.
 */
function formatLocalDateTime(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 19);
  }
  const str = String(value).trim();
  if (!str) return null;
  if (str.endsWith('Z')) {
    return str.slice(0, 19);
  }
  return str.length >= 19 ? str.slice(0, 19) : str;
}

function mapAnnouncementRow(
  row: RawAnnouncementRow,
  user: AuthUser | undefined,
  allowedStoreNames?: string[] | null
): AnnouncementRecord {
  const locationName = row.location_name ? String(row.location_name).trim() : null;
  const authorName = String(row.author_name ?? 'HQ').trim();
  return {
    announcementId: Number(row.announcement_id),
    title: String(row.title ?? ''),
    message: String(row.message ?? ''),
    category: String(row.category ?? 'Announcement').trim(),
    versionTag: row.version_tag ? String(row.version_tag).trim() : null,
    isPinned: Boolean(row.is_pinned),
    isActive: Boolean(row.is_active),
    locationName,
    authorName,
    authorRole: row.author_role ? String(row.author_role).trim() : null,
    createdAt: formatLocalDateTime(row.created_at),
    updatedAt: formatLocalDateTime(row.updated_at),
    canEdit: canManageAnnouncement(user, { authorName, locationName }, allowedStoreNames),
  };
}

export function parseAnnouncementIdParam(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

export interface CreateAnnouncementInput {
  title: string;
  message: string;
  category: AnnouncementCategory;
  versionTag: string | null;
  isPinned: boolean;
  isActive: boolean;
  targetAllStores: boolean;
  targetStores: string[];
}

export function validateCreateAnnouncementInput(
  body: unknown,
  hasAllAccess: boolean,
  allowedStoreNames?: string[] | null
): ValidationResult<CreateAnnouncementInput> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};

  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const message = typeof payload.message === 'string' ? payload.message.trim() : '';
  const rawCategory = payload.category === undefined ? 'Announcement' : payload.category;
  const rawVersion = payload.versionTag;
  const isPinned = payload.isPinned === undefined ? false : Boolean(payload.isPinned);
  const isActive = payload.isActive === undefined ? true : Boolean(payload.isActive);
  const targetAllStores = Boolean(payload.targetAllStores);

  if (title.length < 1 || title.length > TITLE_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `Title is required and must be 1–${TITLE_MAX_LENGTH} characters.`,
    };
  }

  if (message.length < 1 || message.length > MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `Message is required and must be 1–${MESSAGE_MAX_LENGTH.toLocaleString()} characters.`,
    };
  }

  if (!isValidAnnouncementCategory(rawCategory)) {
    return {
      ok: false,
      status: 400,
      error: `Category must be one of: ${ANNOUNCEMENT_CATEGORIES.join(', ')}.`,
    };
  }
  const category = rawCategory.trim() as AnnouncementCategory;

  let versionTag: string | null = null;
  if (rawVersion !== undefined && rawVersion !== null) {
    if (typeof rawVersion !== 'string') {
      return { ok: false, status: 400, error: 'Version tag must be a string.' };
    }
    const trimmed = rawVersion.trim();
    if (trimmed.length > VERSION_TAG_MAX_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `Version tag cannot exceed ${VERSION_TAG_MAX_LENGTH} characters.`,
      };
    }
    versionTag = trimmed.length > 0 ? trimmed : null;
  }

  if (targetAllStores) {
    if (!hasAllAccess) {
      return {
        ok: false,
        status: 403,
        error: 'Area Managers cannot broadcast announcements to All Stores. Select one or more assigned stores instead.',
      };
    }
    return {
      ok: true,
      data: {
        title,
        message,
        category,
        versionTag,
        isPinned,
        isActive,
        targetAllStores: true,
        targetStores: [],
      },
    };
  }

  if (!Array.isArray(payload.targetStores) || payload.targetStores.length === 0) {
    return {
      ok: false,
      status: 400,
      error: hasAllAccess
        ? 'Select All Stores or at least one target store.'
        : 'Select at least one assigned store.',
    };
  }

  const seen = new Set<string>();
  const targetStores: string[] = [];
  for (const raw of payload.targetStores) {
    if (typeof raw !== 'string') {
      return { ok: false, status: 400, error: 'Each target store must be a valid store name.' };
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 50) {
      return { ok: false, status: 400, error: 'Invalid target store name.' };
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (!hasAllAccess && !isStoreAllowed(allowedStoreNames, trimmed)) {
      return {
        ok: false,
        status: 403,
        error: `You do not have access to post announcements to "${trimmed}".`,
      };
    }
    targetStores.push(trimmed);
  }

  if (targetStores.length === 0) {
    return { ok: false, status: 400, error: 'Select at least one target store.' };
  }

  return {
    ok: true,
    data: {
      title,
      message,
      category,
      versionTag,
      isPinned,
      isActive,
      targetAllStores: false,
      targetStores,
    },
  };
}

export interface UpdateAnnouncementInput {
  title?: string;
  message?: string;
  category?: AnnouncementCategory;
  versionTag?: string | null;
  isPinned?: boolean;
  isActive?: boolean;
  locationName?: string | null;
}

export function validateUpdateAnnouncementInput(
  body: unknown,
  hasAllAccess: boolean,
  allowedStoreNames?: string[] | null
): ValidationResult<UpdateAnnouncementInput> {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const updates: UpdateAnnouncementInput = {};

  if (payload.title !== undefined) {
    if (typeof payload.title !== 'string') {
      return { ok: false, status: 400, error: 'Title must be a string.' };
    }
    const title = payload.title.trim();
    if (title.length < 1 || title.length > TITLE_MAX_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `Title is required and must be 1–${TITLE_MAX_LENGTH} characters.`,
      };
    }
    updates.title = title;
  }

  if (payload.message !== undefined) {
    if (typeof payload.message !== 'string') {
      return { ok: false, status: 400, error: 'Message must be a string.' };
    }
    const message = payload.message.trim();
    if (message.length < 1 || message.length > MESSAGE_MAX_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `Message is required and must be 1–${MESSAGE_MAX_LENGTH.toLocaleString()} characters.`,
      };
    }
    updates.message = message;
  }

  if (payload.category !== undefined) {
    if (!isValidAnnouncementCategory(payload.category)) {
      return {
        ok: false,
        status: 400,
        error: `Category must be one of: ${ANNOUNCEMENT_CATEGORIES.join(', ')}.`,
      };
    }
    updates.category = payload.category.trim() as AnnouncementCategory;
  }

  if (payload.versionTag !== undefined) {
    if (payload.versionTag === null) {
      updates.versionTag = null;
    } else if (typeof payload.versionTag === 'string') {
      const trimmed = payload.versionTag.trim();
      if (trimmed.length > VERSION_TAG_MAX_LENGTH) {
        return {
          ok: false,
          status: 400,
          error: `Version tag cannot exceed ${VERSION_TAG_MAX_LENGTH} characters.`,
        };
      }
      updates.versionTag = trimmed.length > 0 ? trimmed : null;
    } else {
      return { ok: false, status: 400, error: 'Version tag must be a string or null.' };
    }
  }

  if (payload.isPinned !== undefined) {
    if (typeof payload.isPinned !== 'boolean') {
      return { ok: false, status: 400, error: 'isPinned must be true or false.' };
    }
    updates.isPinned = payload.isPinned;
  }

  if (payload.isActive !== undefined) {
    if (typeof payload.isActive !== 'boolean') {
      return { ok: false, status: 400, error: 'isActive must be true or false.' };
    }
    updates.isActive = payload.isActive;
  }

  if (payload.locationName !== undefined) {
    if (payload.locationName === null || payload.locationName === '') {
      if (!hasAllAccess) {
        return {
          ok: false,
          status: 403,
          error: 'Area Managers cannot change an announcement to All Stores.',
        };
      }
      updates.locationName = null;
    } else if (typeof payload.locationName === 'string') {
      const trimmed = payload.locationName.trim();
      if (trimmed.length > 50) {
        return { ok: false, status: 400, error: 'Invalid target store name.' };
      }
      if (!hasAllAccess && !isStoreAllowed(allowedStoreNames, trimmed)) {
        return {
          ok: false,
          status: 403,
          error: `You do not have access to assign announcements to "${trimmed}".`,
        };
      }
      updates.locationName = trimmed;
    } else {
      return { ok: false, status: 400, error: 'locationName must be a string or null.' };
    }
  }

  if (Object.keys(updates).length === 0) {
    return { ok: false, status: 400, error: 'No fields provided to update.' };
  }

  return { ok: true, data: updates };
}

/**
 * Builds the SQL visibility clause for an authenticated user.
 * - Full-access roles see all announcements.
 * - Scoped users (Area Manager) see global (NULL) announcements plus their assigned stores.
 */
function buildVisibilityWhereSql(
  request: sql.Request,
  allowedStoreNames: string[] | undefined
): string {
  if (!allowedStoreNames) return '';
  if (allowedStoreNames.length === 0) {
    return 'AND location_name IS NULL';
  }
  const params = allowedStoreNames.map((name, i) => {
    request.input(`visStore${i}`, sql.VarChar(50), name);
    return `@visStore${i}`;
  });
  return `AND (location_name IS NULL OR location_name IN (${params.join(',')}))`;
}

async function resolveActiveStoreNames(
  pool: sql.ConnectionPool,
  requestedNames: string[]
): Promise<{ ok: true; canonicalNames: string[] } | { ok: false; missing: string[] }> {
  const req = pool.request();
  const params = requestedNames.map((name, i) => {
    req.input(`reqStore${i}`, sql.VarChar(50), name);
    return `@reqStore${i}`;
  });
  const result = await req.query(`
    SELECT LOCATIONNAME
    FROM dbo.dts_location
    WHERE IsActive = 1 AND access = 'Store' AND LOCATIONNAME IN (${params.join(',')})
  `);

  const canonicalByLower = new Map<string, string>();
  for (const row of result.recordset as Array<{ LOCATIONNAME: string }>) {
    const clean = String(row.LOCATIONNAME ?? '').trim();
    if (clean) canonicalByLower.set(clean.toLowerCase(), clean);
  }

  const missing: string[] = [];
  const canonicalNames: string[] = [];
  for (const name of requestedNames) {
    const canonical = canonicalByLower.get(name.toLowerCase());
    if (!canonical) {
      missing.push(name);
    } else {
      canonicalNames.push(canonical);
    }
  }

  if (missing.length > 0) {
    return { ok: false, missing };
  }
  return { ok: true, canonicalNames };
}

export const announcementsRouter = Router();

announcementsRouter.use(requireAuth);
announcementsRouter.use(enforceStoreScope);

/**
 * Read-only active announcements feed for Dashboard preview.
 * Available to any signed-in user within their store scope (global + assigned stores).
 */
announcementsRouter.get('/active', async (req: AuthenticatedRequest, res) => {
  const rawLimit = Number(req.query.limit ?? 5);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 20) : 5;

  try {
    const pool = await getPool();
    const request = pool.request();
    request.input('limit', sql.Int, limit);
    const visSql = buildVisibilityWhereSql(request, req.allowedStoreNames);

    const result = await request.query(`
      SELECT TOP (@limit)
        announcement_id,
        title,
        message,
        category,
        version_tag,
        is_pinned,
        is_active,
        location_name,
        author_name,
        author_role,
        created_at,
        updated_at
      FROM dbo.dts_announcements
      WHERE is_active = 1
        ${visSql}
      ORDER BY is_pinned DESC, created_at DESC, announcement_id DESC
    `);

    const announcements = (result.recordset as RawAnnouncementRow[]).map((row) =>
      mapAnnouncementRow(row, req.user, req.allowedStoreNames)
    );

    res.json({ announcements });
  } catch (error) {
    console.error('Error fetching active announcements:', error);
    res.status(500).json({ error: 'Failed to load active announcements.' });
  }
});

// All management endpoints below require the 'announcements' module permission
announcementsRouter.use(requireModuleAccess('announcements'));

announcementsRouter.get('/stores', listScopedStoresHandler);

announcementsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'ALL';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const scope = typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'all';
  const locationName = typeof req.query.locationName === 'string' ? req.query.locationName.trim() : '';

  try {
    const pool = await getPool();
    const listReq = pool.request();
    const whereClauses: string[] = ['1 = 1'];

    const visSql = buildVisibilityWhereSql(listReq, req.allowedStoreNames);
    if (visSql) whereClauses.push(visSql.replace(/^AND\s+/i, ''));

    if (category && category !== 'ALL') {
      listReq.input('category', sql.VarChar(40), category);
      whereClauses.push('category = @category');
    }

    if (status === 'active') {
      whereClauses.push('is_active = 1');
    } else if (status === 'inactive') {
      whereClauses.push('is_active = 0');
    }

    if (scope === 'global') {
      whereClauses.push('location_name IS NULL');
    } else if (locationName && locationName.toUpperCase() !== 'ALL') {
      listReq.input('filterLocation', sql.VarChar(50), locationName);
      whereClauses.push('location_name = @filterLocation');
    } else if (scope === 'store') {
      whereClauses.push('location_name IS NOT NULL');
      const scopedSql = allowedStoresSql(listReq, req.allowedStoreNames, 'location_name');
      if (scopedSql) whereClauses.push(scopedSql.replace(/^AND\s+/i, ''));
    }

    if (search) {
      listReq.input('search', sql.NVarChar(250), `%${search}%`);
      whereClauses.push(
        `(title LIKE @search OR message LIKE @search OR author_name LIKE @search OR ISNULL(version_tag, '') LIKE @search OR ISNULL(location_name, '') LIKE @search)`
      );
    }

    const summaryReq = pool.request();
    const summaryVisSql = buildVisibilityWhereSql(summaryReq, req.allowedStoreNames);

    const [listResult, summaryResult] = await Promise.all([
      listReq.query(`
        SELECT
          announcement_id,
          title,
          message,
          category,
          version_tag,
          is_pinned,
          is_active,
          location_name,
          author_name,
          author_role,
          created_at,
          updated_at
        FROM dbo.dts_announcements
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY is_pinned DESC, created_at DESC, announcement_id DESC
      `),
      summaryReq.query(`
        SELECT
          COUNT(*) AS totalCount,
          SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS activeCount,
          SUM(CASE WHEN is_pinned = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS pinnedCount,
          SUM(CASE WHEN location_name IS NULL AND is_active = 1 THEN 1 ELSE 0 END) AS globalActiveCount
        FROM dbo.dts_announcements
        WHERE 1 = 1 ${summaryVisSql}
      `),
    ]);

    const announcements = (listResult.recordset as RawAnnouncementRow[]).map((row) =>
      mapAnnouncementRow(row, req.user, req.allowedStoreNames)
    );

    const s = summaryResult.recordset[0] ?? {};
    res.json({
      categories: ANNOUNCEMENT_CATEGORIES,
      canTargetAllStores: hasAllStoreAccess(req.user),
      summary: {
        total: Number(s.totalCount ?? 0),
        active: Number(s.activeCount ?? 0),
        pinned: Number(s.pinnedCount ?? 0),
        globalActive: Number(s.globalActiveCount ?? 0),
      },
      announcements,
    });
  } catch (error) {
    console.error('Error listing announcements:', error);
    res.status(500).json({ error: 'Failed to load announcements.' });
  }
});

announcementsRouter.post('/', async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const hasAllAccess = hasAllStoreAccess(user);
  const validation = validateCreateAnnouncementInput(req.body, hasAllAccess, req.allowedStoreNames);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }

  const { title, message, category, versionTag, isPinned, isActive, targetAllStores, targetStores } =
    validation.data;

  try {
    const pool = await getPool();

    let targets: Array<string | null> = [null];
    if (!targetAllStores) {
      const storeCheck = await resolveActiveStoreNames(pool, targetStores);
      if (!storeCheck.ok) {
        res.status(400).json({
          error: `One or more selected stores are invalid or inactive: ${storeCheck.missing.join(', ')}`,
        });
        return;
      }
      targets = storeCheck.canonicalNames;
    }

    const authorName = formatAuthorName(user);
    const authorRole = user.access.slice(0, 50);

    const tx = new sql.Transaction(pool);
    await tx.begin();

    try {
      const inserted: AnnouncementRecord[] = [];
      for (const loc of targets) {
        const result = await tx
          .request()
          .input('title', sql.NVarChar(200), title)
          .input('message', sql.NVarChar(sql.MAX), message)
          .input('category', sql.VarChar(40), category)
          .input('versionTag', sql.VarChar(30), versionTag)
          .input('isPinned', sql.Bit, isPinned ? 1 : 0)
          .input('isActive', sql.Bit, isActive ? 1 : 0)
          .input('locationName', sql.VarChar(50), loc)
          .input('authorName', sql.VarChar(100), authorName)
          .input('authorRole', sql.VarChar(50), authorRole)
          .query(`
            INSERT INTO dbo.dts_announcements (
              title, message, category, version_tag, is_pinned, is_active,
              location_name, author_name, author_role, created_at
            )
            OUTPUT
              INSERTED.announcement_id,
              INSERTED.title,
              INSERTED.message,
              INSERTED.category,
              INSERTED.version_tag,
              INSERTED.is_pinned,
              INSERTED.is_active,
              INSERTED.location_name,
              INSERTED.author_name,
              INSERTED.author_role,
              INSERTED.created_at,
              INSERTED.updated_at
            VALUES (
              @title, @message, @category, @versionTag, @isPinned, @isActive,
              @locationName, @authorName, @authorRole, SYSDATETIME()
            )
          `);

        const row = result.recordset[0] as RawAnnouncementRow | undefined;
        if (row) {
          inserted.push(mapAnnouncementRow(row, user, req.allowedStoreNames));
        }
      }

      await tx.commit();

      res.status(201).json({
        message:
          inserted.length === 1
            ? 'Announcement posted successfully.'
            : `Announcement posted to ${inserted.length} stores successfully.`,
        count: inserted.length,
        announcements: inserted,
      });
    } catch (innerError) {
      await tx.rollback().catch(() => {});
      throw innerError;
    }
  } catch (error) {
    console.error('Error creating announcement:', error);
    res.status(500).json({ error: 'Failed to create announcement.' });
  }
});

announcementsRouter.patch('/:id', async (req: AuthenticatedRequest, res) => {
  const announcementId = parseAnnouncementIdParam(req.params.id);
  if (!announcementId) {
    res.status(400).json({ error: 'Invalid announcement ID.' });
    return;
  }

  const user = req.user!;
  const hasAllAccess = hasAllStoreAccess(user);
  const validation = validateUpdateAnnouncementInput(req.body, hasAllAccess, req.allowedStoreNames);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }

  try {
    const pool = await getPool();
    const existingResult = await pool
      .request()
      .input('id', sql.Int, announcementId)
      .query(`
        SELECT TOP 1
          announcement_id, title, message, category, version_tag,
          is_pinned, is_active, location_name, author_name, author_role, created_at, updated_at
        FROM dbo.dts_announcements
        WHERE announcement_id = @id
      `);

    if (existingResult.recordset.length === 0) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }

    const existing = existingResult.recordset[0] as RawAnnouncementRow;
    const existingLocation = existing.location_name ? String(existing.location_name).trim() : null;
    const existingAuthor = String(existing.author_name ?? '').trim();

    if (
      !canManageAnnouncement(
        user,
        { authorName: existingAuthor, locationName: existingLocation },
        req.allowedStoreNames
      )
    ) {
      res.status(403).json({
        error: 'Only the announcement author or an Administrator can modify this announcement.',
      });
      return;
    }

    const updates = { ...validation.data };
    if (updates.locationName !== undefined && updates.locationName !== null) {
      const storeCheck = await resolveActiveStoreNames(pool, [updates.locationName]);
      if (!storeCheck.ok) {
        res.status(400).json({ error: `Store "${updates.locationName}" is invalid or inactive.` });
        return;
      }
      updates.locationName = storeCheck.canonicalNames[0] ?? updates.locationName;
    }

    const updateReq = pool.request().input('id', sql.Int, announcementId);
    const setClauses: string[] = ['updated_at = SYSDATETIME()'];

    if (updates.title !== undefined) {
      updateReq.input('title', sql.NVarChar(200), updates.title);
      setClauses.push('title = @title');
    }
    if (updates.message !== undefined) {
      updateReq.input('message', sql.NVarChar(sql.MAX), updates.message);
      setClauses.push('message = @message');
    }
    if (updates.category !== undefined) {
      updateReq.input('category', sql.VarChar(40), updates.category);
      setClauses.push('category = @category');
    }
    if (updates.versionTag !== undefined) {
      updateReq.input('versionTag', sql.VarChar(30), updates.versionTag);
      setClauses.push('version_tag = @versionTag');
    }
    if (updates.isPinned !== undefined) {
      updateReq.input('isPinned', sql.Bit, updates.isPinned ? 1 : 0);
      setClauses.push('is_pinned = @isPinned');
    }
    if (updates.isActive !== undefined) {
      updateReq.input('isActive', sql.Bit, updates.isActive ? 1 : 0);
      setClauses.push('is_active = @isActive');
    }
    if (updates.locationName !== undefined) {
      updateReq.input('locationName', sql.VarChar(50), updates.locationName);
      setClauses.push('location_name = @locationName');
    }

    const updatedResult = await updateReq.query(`
      UPDATE dbo.dts_announcements
      SET ${setClauses.join(', ')}
      OUTPUT
        INSERTED.announcement_id,
        INSERTED.title,
        INSERTED.message,
        INSERTED.category,
        INSERTED.version_tag,
        INSERTED.is_pinned,
        INSERTED.is_active,
        INSERTED.location_name,
        INSERTED.author_name,
        INSERTED.author_role,
        INSERTED.created_at,
        INSERTED.updated_at
      WHERE announcement_id = @id
    `);

    const row = updatedResult.recordset[0] as RawAnnouncementRow;
    res.json({
      message: 'Announcement updated successfully.',
      announcement: mapAnnouncementRow(row, user, req.allowedStoreNames),
    });
  } catch (error) {
    console.error('Error updating announcement:', error);
    res.status(500).json({ error: 'Failed to update announcement.' });
  }
});

announcementsRouter.delete('/:id', async (req: AuthenticatedRequest, res) => {
  const announcementId = parseAnnouncementIdParam(req.params.id);
  if (!announcementId) {
    res.status(400).json({ error: 'Invalid announcement ID.' });
    return;
  }

  const user = req.user!;

  try {
    const pool = await getPool();
    const existingResult = await pool
      .request()
      .input('id', sql.Int, announcementId)
      .query(`
        SELECT TOP 1 announcement_id, author_name, location_name
        FROM dbo.dts_announcements
        WHERE announcement_id = @id
      `);

    if (existingResult.recordset.length === 0) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }

    const row = existingResult.recordset[0] as {
      announcement_id: number;
      author_name: string;
      location_name: string | null;
    };

    if (
      !canManageAnnouncement(
        user,
        {
          authorName: String(row.author_name ?? '').trim(),
          locationName: row.location_name ? String(row.location_name).trim() : null,
        },
        req.allowedStoreNames
      )
    ) {
      res.status(403).json({
        error: 'Only the announcement author or an Administrator can delete this announcement.',
      });
      return;
    }

    await pool
      .request()
      .input('id', sql.Int, announcementId)
      .query('DELETE FROM dbo.dts_announcements WHERE announcement_id = @id');

    res.json({ message: 'Announcement deleted successfully.', announcementId });
  } catch (error) {
    console.error('Error deleting announcement:', error);
    res.status(500).json({ error: 'Failed to delete announcement.' });
  }
});
