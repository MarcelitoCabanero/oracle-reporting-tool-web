import assert from 'node:assert/strict';
import test from 'node:test';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  ALL_MODULE_KEYS,
  requireAdmin,
  requireModuleAccess,
  resolveAllowedModules,
} from '../auth/moduleAccess.js';
import type { AuthUser } from '../auth/token.service.js';
import {
  resolveNextUserLocationId,
  validateCreateUserInput,
  validateModuleSelectionInput,
  validateResetPasswordInput,
  validateStoreAssignmentInput,
  validateUpdateUserInput,
} from './admin.routes.js';

const adminUser: AuthUser = {
  locationId: 1,
  locationName: 'Head Office',
  username: 'admin1',
  access: 'admin',
};

const opManager: AuthUser = {
  locationId: 2,
  locationName: 'Josan',
  username: 'josan',
  access: 'Operation Manager',
};

function mockRes(): { res: Response; statusCode: number; body: unknown } {
  const state = { statusCode: 200, body: undefined as unknown };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;
  return {
    res,
    get statusCode() {
      return state.statusCode;
    },
    get body() {
      return state.body;
    },
  };
}

test('resolveAllowedModules handles default rollout, custom checklists, zero-module lockouts, and admins', () => {
  // No custom rows -> default all active modules allowed
  const defaultResolved = resolveAllowedModules('Operation Manager', []);
  assert.equal(defaultResolved.hasCustomModules, false);
  assert.deepEqual(defaultResolved.allowedModules, [...ALL_MODULE_KEYS]);

  // Explicit custom rows -> only allowed keys
  const customResolved = resolveAllowedModules('Area Manager', [
    { module_key: 'bom', is_allowed: 1 },
    { module_key: 'deposit', is_allowed: true },
    { module_key: 'rof', is_allowed: 0 },
  ]);
  assert.equal(customResolved.hasCustomModules, true);
  assert.deepEqual(customResolved.allowedModules, ['bom', 'deposit']);

  // Explicit all-false -> 0 allowed modules (not treated as default!)
  const lockedOut = resolveAllowedModules('Department', [{ module_key: 'dashboard', is_allowed: 0 }]);
  assert.equal(lockedOut.hasCustomModules, true);
  assert.deepEqual(lockedOut.allowedModules, []);

  // Admin always gets all active modules regardless of rows
  const adminResolved = resolveAllowedModules('admin', [{ module_key: 'dashboard', is_allowed: 0 }]);
  assert.equal(adminResolved.hasCustomModules, false);
  assert.deepEqual(adminResolved.allowedModules, [...ALL_MODULE_KEYS]);
});

test('requireAdmin blocks non-admins with 403 and allows admin', () => {
  let nextCalled = false;
  const nonAdminRes = mockRes();
  requireAdmin({ user: opManager } as unknown as AuthenticatedRequest, nonAdminRes.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(nonAdminRes.statusCode, 403);

  const adminRes = mockRes();
  requireAdmin({ user: adminUser } as unknown as AuthenticatedRequest, adminRes.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test('requireModuleAccess enforces module permissions and always permits admin', async () => {
  const guard = requireModuleAccess('deposit', async () => ['dashboard', 'bom']);

  let nextCalled = false;
  const blockedRes = mockRes();
  await guard({ user: opManager } as unknown as AuthenticatedRequest, blockedRes.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(blockedRes.statusCode, 403);

  const bomGuard = requireModuleAccess('bom', async () => ['dashboard', 'bom']);
  const okRes = mockRes();
  await bomGuard({ user: opManager } as unknown as AuthenticatedRequest, okRes.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);

  // Admin bypasses custom restriction lookup
  let adminNext = false;
  const adminRes = mockRes();
  await guard({ user: adminUser } as unknown as AuthenticatedRequest, adminRes.res, () => {
    adminNext = true;
  });
  assert.equal(adminNext, true);
});

test('admin user validators enforce bounds, roles, self-lockout protection, and valid module keys', () => {
  assert.equal(
    validateCreateUserInput({
      locationName: 'Jane Doe',
      username: 'bad user',
      password: 'password123',
      access: 'Executive',
    }).ok,
    false
  );
  assert.equal(
    validateCreateUserInput({
      locationName: 'Jane Doe',
      username: 'jdoe',
      password: '123',
      access: 'Executive',
    }).ok,
    false
  );
  assert.equal(
    validateCreateUserInput({
      locationName: 'Jane Doe',
      username: 'jdoe',
      password: 'password123',
      access: 'Store',
    }).ok,
    false
  );
  const validCreate = validateCreateUserInput({
    locationName: 'Jane Doe',
    username: 'jdoe',
    password: 'password123',
    access: 'operation manager',
    allowedModules: ['bom', 'deposit', 'bom'],
  });
  assert.equal(validCreate.ok, true);
  if (validCreate.ok) {
    assert.equal(validCreate.data.access, 'Operation Manager');
    assert.deepEqual(validCreate.data.allowedModules, ['bom', 'deposit']);
  }

  // Self-deactivation and self-demotion rejected
  assert.equal(
    validateUpdateUserInput(
      { locationName: 'Head Office', username: 'admin1', access: 'admin', isActive: false },
      1,
      1
    ).ok,
    false
  );
  assert.equal(
    validateUpdateUserInput(
      { locationName: 'Head Office', username: 'admin1', access: 'Executive', isActive: true },
      1,
      1
    ).ok,
    false
  );

  // Updating another user succeeds
  assert.equal(
    validateUpdateUserInput(
      { locationName: 'Josan', username: 'josan', access: 'Operation Manager', isActive: false },
      2,
      1
    ).ok,
    true
  );

  // Reset password & module selection validation
  assert.equal(validateResetPasswordInput({ newPassword: '   ' }).ok, false);
  assert.equal(validateResetPasswordInput({ newPassword: 'ValidPass1' }).ok, true);
  assert.equal(validateModuleSelectionInput({ allowedModules: ['unknown-mod'] }).ok, false);
  assert.deepEqual(validateModuleSelectionInput({ allowedModules: null }), {
    ok: true,
    data: { allowedModules: null },
  });
});

test('resolveNextUserLocationId starts at 100 and never spills into the 2000+ store series', () => {
  assert.equal(resolveNextUserLocationId(null), 100);
  assert.equal(resolveNextUserLocationId(100), 101);
  assert.equal(resolveNextUserLocationId(124), 125);
  assert.equal(resolveNextUserLocationId(1998), 1999);
  assert.equal(resolveNextUserLocationId(1999), null);
});

test('validateStoreAssignmentInput enforces positive integer arrays and deduplicates IDs', () => {
  assert.equal(validateStoreAssignmentInput(null).ok, false);
  assert.equal(validateStoreAssignmentInput({ storeIds: '2001' }).ok, false);
  assert.equal(validateStoreAssignmentInput({ storeIds: [2001, -5] }).ok, false);
  assert.equal(validateStoreAssignmentInput({ storeIds: [2001, 2002.5] }).ok, false);
  assert.equal(validateStoreAssignmentInput({ storeIds: ['abc'] }).ok, false);

  assert.deepEqual(validateStoreAssignmentInput({ storeIds: [] }), {
    ok: true,
    data: { storeIds: [] },
  });
  assert.deepEqual(validateStoreAssignmentInput({ storeIds: [2005, 2001, 2005, '2003'] }), {
    ok: true,
    data: { storeIds: [2001, 2003, 2005] },
  });
});
