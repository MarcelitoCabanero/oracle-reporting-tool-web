import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_MODULE_KEYS, resolveAllowedModules } from '../auth/moduleAccess.js';
import type { AuthUser } from '../auth/token.service.js';
import {
  canVerifyOrReopenEod,
  formatPhWallClockDateTime,
  parseEodIdParam,
  parseLast4HoursJson,
  resolveVerifierDisplayName,
  validateListQuery,
} from './viberSales.routes.js';

const adminUser: AuthUser = {
  locationId: 100,
  locationName: 'Head Office Admin',
  username: 'admin1',
  access: 'admin',
};

const areaManager: AuthUser = {
  locationId: 101,
  locationName: 'Juan Dela Cruz',
  username: 'jdelacruz',
  access: 'Area Manager',
};

const opsManager: AuthUser = {
  locationId: 102,
  locationName: 'Ops Lead',
  username: 'ops1',
  access: 'Operation Manager',
};

const executiveUser: AuthUser = {
  locationId: 103,
  locationName: 'Exec Viewer',
  username: 'exec1',
  access: 'Executive',
};

test('viber-sales module key is registered in ALL_MODULE_KEYS and resolved properly', () => {
  assert.ok(ALL_MODULE_KEYS.includes('viber-sales'));

  const custom = resolveAllowedModules('Area Manager', [
    { module_key: 'dashboard', is_allowed: 1 },
    { module_key: 'viber-sales', is_allowed: 1 },
  ]);
  assert.deepEqual(custom.allowedModules, ['dashboard', 'viber-sales']);
});

test('canVerifyOrReopenEod allows only admin and Area Manager', () => {
  assert.equal(canVerifyOrReopenEod(adminUser), true);
  assert.equal(canVerifyOrReopenEod(areaManager), true);
  assert.equal(canVerifyOrReopenEod(opsManager), false);
  assert.equal(canVerifyOrReopenEod(executiveUser), false);
  assert.equal(canVerifyOrReopenEod(undefined), false);
});

test('resolveVerifierDisplayName prefers locationName, falls back to username, and caps at 120 chars', () => {
  assert.equal(resolveVerifierDisplayName(areaManager), 'Juan Dela Cruz');
  assert.equal(
    resolveVerifierDisplayName({ ...areaManager, locationName: '   ' }),
    'jdelacruz'
  );
  const longName = 'A'.repeat(150);
  assert.equal(
    resolveVerifierDisplayName({ ...areaManager, locationName: longName }).length,
    120
  );
});

test('parseEodIdParam accepts positive integers only', () => {
  assert.equal(parseEodIdParam('42'), 42);
  assert.equal(parseEodIdParam(1), 1);
  assert.equal(parseEodIdParam('0'), null);
  assert.equal(parseEodIdParam('-5'), null);
  assert.equal(parseEodIdParam('3.14'), null);
  assert.equal(parseEodIdParam('abc'), null);
});

test('parseLast4HoursJson handles valid JSON, malformed JSON, null, and numeric coercion', () => {
  const valid = parseLast4HoursJson(
    JSON.stringify([
      { hourLabel: '6:00 PM - 7:00 PM', ringQty: 18, shellQty: 12 },
      { hourLabel: '7:00 PM - 8:00 PM', ringQty: '24', shellQty: null },
      { hourLabel: '', ringQty: 5, shellQty: 5 },
    ])
  );
  assert.deepEqual(valid, [
    { hourLabel: '6:00 PM - 7:00 PM', ringQty: 18, shellQty: 12 },
    { hourLabel: '7:00 PM - 8:00 PM', ringQty: 24, shellQty: 0 },
  ]);

  assert.deepEqual(parseLast4HoursJson(null), []);
  assert.deepEqual(parseLast4HoursJson(''), []);
  assert.deepEqual(parseLast4HoursJson('{not-json'), []);
  assert.deepEqual(parseLast4HoursJson('{"not":"array"}'), []);
});

test('validateListQuery validates dates, status, location, and search', () => {
  const ok = validateListQuery({
    dateFrom: '2026-12-01',
    dateTo: '2026-12-07',
    locationName: 'PH002-MOA',
    status: 'pending',
    search: '  Maria  ',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.dateFrom, '2026-12-01');
    assert.equal(ok.data.dateTo, '2026-12-07');
    assert.equal(ok.data.locationName, 'PH002-MOA');
    assert.equal(ok.data.status, 'Pending');
    assert.equal(ok.data.search, 'Maria');
  }

  const badRange = validateListQuery({ dateFrom: '2026-12-10', dateTo: '2026-12-05' });
  assert.equal(badRange.ok, false);

  const badStatus = validateListQuery({
    dateFrom: '2026-12-01',
    dateTo: '2026-12-07',
    status: 'Rejected',
  });
  assert.equal(badStatus.ok, false);
});

test('formatPhWallClockDateTime strips trailing Z so PH wall-clock times are not double-offset', () => {
  assert.equal(
    formatPhWallClockDateTime(new Date('2026-12-11T22:15:30.000Z')),
    '2026-12-11T22:15:30'
  );
  assert.equal(formatPhWallClockDateTime('2026-12-11T22:15:30.123Z'), '2026-12-11T22:15:30');
  assert.equal(formatPhWallClockDateTime(null), null);
});
