import { Router, type Response } from 'express';
import { getPool, sql } from '../../database/db.js';
import { createToken, type AuthUser } from './token.service.js';
import { requireAuth, type AuthenticatedRequest } from './auth.middleware.js';
import { getUserAllowedModules, normalizeCanonicalRole } from './moduleAccess.js';

export const authRouter = Router();

export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 50;

export type ChangePasswordValidationResult =
  | { ok: true; currentPassword: string; newPassword: string }
  | { ok: false; error: string };

export function validateChangePasswordInput(body: unknown): ChangePasswordValidationResult {
  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const { currentPassword, newPassword } = payload;

  if (
    typeof currentPassword !== 'string' ||
    typeof newPassword !== 'string' ||
    currentPassword.length === 0 ||
    newPassword.length === 0
  ) {
    return { ok: false, error: 'Current password and new password are required.' };
  }

  if (newPassword.trim().length === 0) {
    return { ok: false, error: 'New password cannot contain only spaces.' };
  }

  if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `New password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters.`,
    };
  }

  if (newPassword === currentPassword) {
    return { ok: false, error: 'New password must be different from your current password.' };
  }

  return { ok: true, currentPassword, newPassword };
}

export interface ChangePasswordDeps {
  findActiveAccount: (locationId: number, username: string) => Promise<{ password: string | null } | null>;
  updateAccountPassword: (locationId: number, username: string, newPassword: string) => Promise<number>;
}

const defaultChangePasswordDeps: ChangePasswordDeps = {
  async findActiveAccount(locationId, username) {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('locationId', sql.Int, locationId)
      .input('username', sql.VarChar(50), username)
      .query(`
        SELECT TOP 1 password
        FROM dbo.dts_location
        WHERE LOCATIONID = @locationId AND username = @username AND IsActive = 1
      `);
    if (result.recordset.length === 0) return null;
    return { password: result.recordset[0].password ?? null };
  },

  async updateAccountPassword(locationId, username, newPassword) {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('newPassword', sql.VarChar(50), newPassword)
      .input('locationId', sql.Int, locationId)
      .input('username', sql.VarChar(50), username)
      .query(`
        UPDATE dbo.dts_location
        SET password = @newPassword
        WHERE LOCATIONID = @locationId AND username = @username AND IsActive = 1
      `);
    return result.rowsAffected[0] ?? 0;
  },
};

export function createChangePasswordHandler(deps: ChangePasswordDeps = defaultChangePasswordDeps) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required. Please log in.' });
      return;
    }

    const validation = validateChangePasswordInput(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const account = await deps.findActiveAccount(req.user.locationId, req.user.username);
      if (!account) {
        res.status(404).json({ error: 'Account not found or inactive.' });
        return;
      }

      // Return 400 (not 401) so the client's global 401 session-expiry interceptor does not force-logout.
      if (account.password !== validation.currentPassword) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      const affected = await deps.updateAccountPassword(
        req.user.locationId,
        req.user.username,
        validation.newPassword
      );
      if (affected < 1) {
        res.status(404).json({ error: 'Account not found or inactive.' });
        return;
      }

      res.json({ message: 'Password updated successfully.' });
    } catch (error) {
      console.error('Change password error:', error);
      res.status(500).json({ error: 'Failed to update password. Please try again.' });
    }
  };
}

authRouter.post('/login', async (req, res) => {
  const { username, password } = req.body ?? {};

  if (!username || typeof username !== 'string' || !password || typeof password !== 'string') {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('username', sql.VarChar(50), username.trim())
      .query(`
        SELECT TOP 1 LOCATIONID, LOCATIONNAME, ORGLOCATIONREF, username, password, access, IsActive
        FROM dbo.dts_location
        WHERE username = @username AND IsActive = 1
      `);

    if (result.recordset.length === 0) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const row = result.recordset[0];

    // Plaintext password comparison as specified
    if (row.password !== password) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const accessRole = (row.access || '').trim();
    const canonicalRole = normalizeCanonicalRole(accessRole);

    if (!canonicalRole) {
      res.status(403).json({
        error: `Access denied. Role "${accessRole}" is not permitted to access this reporting dashboard. Only Area Managers, Operation Managers, Executives, Departments, and Admins have access.`,
      });
      return;
    }

    const authUser: AuthUser = {
      locationId: row.LOCATIONID,
      locationName: row.LOCATIONNAME,
      username: row.username,
      access: canonicalRole,
    };

    const token = createToken(authUser);
    const allowedModules = await getUserAllowedModules(authUser);

    res.json({
      message: 'Login successful',
      token,
      user: {
        ...authUser,
        allowedModules,
      },
    });
  } catch (error) {
    const err = error as Error;
    console.error('Login error:', err);
    res.status(500).json({
      error: `Database connection error: ${err.message || 'Please ensure the database is reachable.'}`,
    });
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const tokenUser = req.user!;
    const pool = await getPool();
    const accountResult = await pool
      .request()
      .input('locationId', sql.Int, tokenUser.locationId)
      .query(`
        SELECT TOP 1 LOCATIONID, LOCATIONNAME, username, access, IsActive
        FROM dbo.dts_location
        WHERE LOCATIONID = @locationId AND IsActive = 1
      `);

    if (accountResult.recordset.length === 0) {
      res.status(401).json({ error: 'Account is inactive or no longer exists.' });
      return;
    }

    const row = accountResult.recordset[0];
    const canonicalRole = normalizeCanonicalRole(row.access);
    if (!canonicalRole) {
      res.status(403).json({ error: 'Account role is not permitted to access this dashboard.' });
      return;
    }

    const liveUser: AuthUser = {
      locationId: Number(row.LOCATIONID),
      locationName: String(row.LOCATIONNAME ?? '').trim(),
      username: String(row.username ?? '').trim(),
      access: canonicalRole,
    };

    const allowedModules = await getUserAllowedModules(liveUser);
    res.json({
      user: {
        ...liveUser,
        allowedModules,
      },
    });
  } catch (error) {
    console.error('Auth /me module resolution error:', error);
    res.status(500).json({ error: 'Failed to load user session permissions.' });
  }
});

authRouter.post('/change-password', requireAuth, createChangePasswordHandler());
