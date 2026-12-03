import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_MODULE_KEYS, resolveAllowedModules } from '../auth/moduleAccess.js';
import type { AuthUser } from '../auth/token.service.js';
import {
  ANNOUNCEMENT_CATEGORIES,
  canManageAnnouncement,
  formatAuthorName,
  validateCreateAnnouncementInput,
  validateUpdateAnnouncementInput,
} from './announcements.routes.js';

const adminUser: AuthUser = {
  locationId: 100,
  locationName: 'Head Office',
  username: 'admin1',
  access: 'admin',
};

const opsUser: AuthUser = {
  locationId: 101,
  locationName: 'Josan',
  username: 'josan',
  access: 'Operation Manager',
};

const otherHqUser: AuthUser = {
  locationId: 102,
  locationName: 'Marketing HQ',
  username: 'mktg1',
  access: 'Department',
};

const areaManager: AuthUser = {
  locationId: 103,
  locationName: 'AM North',
  username: 'am_north',
  access: 'Area Manager',
};

const amStores = ['PH001-SMN', 'PH002-MOA'];

test('announcements module key is registered in ALL_MODULE_KEYS and resolved properly', () => {
  assert.ok(ALL_MODULE_KEYS.includes('announcements'));
  assert.ok(ANNOUNCEMENT_CATEGORIES.includes('Promos'));

  const custom = resolveAllowedModules('Area Manager', [
    { module_key: 'dashboard', is_allowed: 1 },
    { module_key: 'announcements', is_allowed: 1 },
  ]);
  assert.deepEqual(custom.allowedModules, ['dashboard', 'announcements']);
});

test('validateCreateAnnouncementInput validates fields, presets, and multi-store deduplication', () => {
  const okGlobal = validateCreateAnnouncementInput(
    {
      title: '  Holiday Promo Launch  ',
      message: 'New bundle starts tomorrow.',
      category: 'Promos',
      versionTag: ' v2.1.0 ',
      isPinned: true,
      targetAllStores: true,
    },
    true
  );
  assert.equal(okGlobal.ok, true);
  if (okGlobal.ok) {
    assert.equal(okGlobal.data.title, 'Holiday Promo Launch');
    assert.equal(okGlobal.data.category, 'Promos');
    assert.equal(okGlobal.data.versionTag, 'v2.1.0');
    assert.equal(okGlobal.data.targetAllStores, true);
    assert.deepEqual(okGlobal.data.targetStores, []);
  }

  const dedupedMulti = validateCreateAnnouncementInput(
    {
      title: 'Store Notice',
      message: 'Check chiller temp.',
      category: 'Advisory',
      targetAllStores: false,
      targetStores: ['PH001-SMN', 'ph001-smn', 'PH002-MOA'],
    },
    true
  );
  assert.equal(dedupedMulti.ok, true);
  if (dedupedMulti.ok) {
    assert.deepEqual(dedupedMulti.data.targetStores, ['PH001-SMN', 'PH002-MOA']);
  }

  const badCategory = validateCreateAnnouncementInput(
    { title: 'Hi', message: 'Body', category: 'RandomCat', targetAllStores: true },
    true
  );
  assert.equal(badCategory.ok, false);
  if (!badCategory.ok) assert.equal(badCategory.status, 400);

  const longVersion = validateCreateAnnouncementInput(
    {
      title: 'Hi',
      message: 'Body',
      category: 'System Update',
      versionTag: 'v'.repeat(31),
      targetAllStores: true,
    },
    true
  );
  assert.equal(longVersion.ok, false);
  if (!longVersion.ok) assert.equal(longVersion.status, 400);
});

test('validateCreateAnnouncementInput blocks Area Managers from global broadcast or unassigned stores', () => {
  const blockedGlobal = validateCreateAnnouncementInput(
    {
      title: 'Global attempt',
      message: 'Should fail',
      category: 'Announcement',
      targetAllStores: true,
    },
    false,
    amStores
  );
  assert.equal(blockedGlobal.ok, false);
  if (!blockedGlobal.ok) assert.equal(blockedGlobal.status, 403);

  const blockedUnassigned = validateCreateAnnouncementInput(
    {
      title: 'Unassigned store attempt',
      message: 'Should fail',
      category: 'Announcement',
      targetAllStores: false,
      targetStores: ['PH001-SMN', 'PH099-CEBU'],
    },
    false,
    amStores
  );
  assert.equal(blockedUnassigned.ok, false);
  if (!blockedUnassigned.ok) assert.equal(blockedUnassigned.status, 403);

  const allowedScoped = validateCreateAnnouncementInput(
    {
      title: 'Assigned store notice',
      message: 'Valid for AM',
      category: 'Maintenance',
      targetAllStores: false,
      targetStores: ['PH002-MOA'],
    },
    false,
    amStores
  );
  assert.equal(allowedScoped.ok, true);
});

test('canManageAnnouncement enforces Admin + Author ownership and Area Manager store scope', () => {
  const opsAuthor = formatAuthorName(opsUser);
  const amAuthor = formatAuthorName(areaManager);

  // Admin can manage any row
  assert.equal(
    canManageAnnouncement(adminUser, { authorName: opsAuthor, locationName: null }, undefined),
    true
  );

  // HQ author can manage own post; another HQ user cannot
  assert.equal(
    canManageAnnouncement(opsUser, { authorName: opsAuthor, locationName: null }, undefined),
    true
  );
  assert.equal(
    canManageAnnouncement(otherHqUser, { authorName: opsAuthor, locationName: null }, undefined),
    false
  );

  // Area Manager can manage own post for an assigned store
  assert.equal(
    canManageAnnouncement(areaManager, { authorName: amAuthor, locationName: 'PH001-SMN' }, amStores),
    true
  );

  // Area Manager cannot manage global (NULL) posts even if author string matched, nor unassigned stores
  assert.equal(
    canManageAnnouncement(areaManager, { authorName: amAuthor, locationName: null }, amStores),
    false
  );
  assert.equal(
    canManageAnnouncement(areaManager, { authorName: amAuthor, locationName: 'PH099-CEBU' }, amStores),
    false
  );
  assert.equal(
    canManageAnnouncement(areaManager, { authorName: opsAuthor, locationName: 'PH001-SMN' }, amStores),
    false
  );
});

test('validateUpdateAnnouncementInput supports partial toggles and enforces scope', () => {
  const togglePin = validateUpdateAnnouncementInput({ isPinned: true }, false, amStores);
  assert.equal(togglePin.ok, true);
  if (togglePin.ok) assert.deepEqual(togglePin.data, { isPinned: true });

  const empty = validateUpdateAnnouncementInput({}, true);
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.status, 400);

  const amToGlobal = validateUpdateAnnouncementInput({ locationName: null }, false, amStores);
  assert.equal(amToGlobal.ok, false);
  if (!amToGlobal.ok) assert.equal(amToGlobal.status, 403);

  const amToUnassigned = validateUpdateAnnouncementInput(
    { locationName: 'PH099-CEBU' },
    false,
    amStores
  );
  assert.equal(amToUnassigned.ok, false);
  if (!amToUnassigned.ok) assert.equal(amToUnassigned.status, 403);
});
