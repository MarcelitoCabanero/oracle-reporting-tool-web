import assert from 'node:assert/strict';
import test from 'node:test';
import { sql } from '../../database/db.js';
import {
  applyLocationFilterSql,
  resolveLocationSelection,
  type ResolvedLocationFilter,
} from '../auth/storeScope.js';
import {
  checkRawAllStoresGuardrail,
  resolveQueryPlan,
  validateIsoDateRange,
} from '../menuitem/aggMenuItem.js';
import { parseStoreScope } from './promoSkuTags.js';
import {
  applyPromoFilterSql,
  checkAllStoresCheckDetailsGuardrail,
  computeGrowthPct,
  parsePromoItemNumbers,
  sanitizePromotionsError,
  shiftIsoDateByYears,
} from './promotions.routes.js';

function createMockSqlRequest(): {
  request: sql.Request;
  params: Array<{ name: string; type: unknown; value: unknown }>;
} {
  const params: Array<{ name: string; type: unknown; value: unknown }> = [];
  const request = {
    input(name: string, type: unknown, value: unknown) {
      params.push({ name, type, value });
      return this;
    },
  } as unknown as sql.Request;
  return { request, params };
}

test('validateIsoDateRange accepts valid dates and rejects malformed, impossible, or reversed dates', () => {
  assert.deepEqual(validateIsoDateRange('2026-01-01', '2026-01-31'), {
    ok: true,
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
  });
  assert.deepEqual(validateIsoDateRange('2024-02-29', '2024-02-29'), {
    ok: true,
    dateFrom: '2024-02-29',
    dateTo: '2024-02-29',
  });

  // Malformed or empty
  assert.equal(validateIsoDateRange('', '2026-01-31').ok, false);
  assert.equal(validateIsoDateRange('01/01/2026', '2026-01-31').ok, false);
  assert.equal(validateIsoDateRange('2026-01-01', 'not-a-date').ok, false);

  // Impossible calendar date (2025 is not a leap year)
  assert.equal(validateIsoDateRange('2025-02-29', '2025-03-01').ok, false);
  assert.equal(validateIsoDateRange('2026-04-31', '2026-05-01').ok, false);

  // Reversed range
  const reversed = validateIsoDateRange('2026-02-10', '2026-02-01');
  assert.equal(reversed.ok, false);
  if (!reversed.ok) {
    assert.match(reversed.error, /earlier/i);
  }
});

test('resolveQueryPlan routes to aggregate, hybrid (<=7 trailing days), or raw fallback', () => {
  const coverage = { minDate: '2026-01-01', maxDate: '2026-12-14' };

  // Fully covered -> aggregate
  assert.deepEqual(resolveQueryPlan('2026-01-01', '2026-12-14', coverage), {
    mode: 'aggregate',
    aggFrom: '2026-01-01',
    aggTo: '2026-12-14',
  });

  // Trailing 1..7 days past maxDate -> hybrid
  assert.deepEqual(resolveQueryPlan('2026-12-01', '2026-12-15', coverage), {
    mode: 'hybrid',
    aggFrom: '2026-12-01',
    aggTo: '2026-12-14',
    rawFrom: '2026-12-15',
    rawTo: '2026-12-15',
  });
  assert.deepEqual(resolveQueryPlan('2026-12-01', '2026-12-21', coverage), {
    mode: 'hybrid',
    aggFrom: '2026-12-01',
    aggTo: '2026-12-14',
    rawFrom: '2026-12-15',
    rawTo: '2026-12-21',
  });

  // > 7 trailing days or before minDate or null coverage -> raw
  assert.deepEqual(resolveQueryPlan('2026-12-01', '2026-12-22', coverage), {
    mode: 'raw',
    rawFrom: '2026-12-01',
    rawTo: '2026-12-22',
  });
  assert.deepEqual(resolveQueryPlan('2025-12-01', '2026-01-10', coverage), {
    mode: 'raw',
    rawFrom: '2025-12-01',
    rawTo: '2026-01-10',
  });
  assert.deepEqual(resolveQueryPlan('2026-01-01', '2026-01-31', null), {
    mode: 'raw',
    rawFrom: '2026-01-01',
    rawTo: '2026-01-31',
  });
});

test('raw ALL STORES guardrails allow aggregate/single-store and block >31d raw multi-store scans', () => {
  const allStores: ResolvedLocationFilter = {
    isAllStores: true,
    isMultiStore: true,
    selectedLocations: [],
    locationLabel: 'ALL',
  };
  const singleStore: ResolvedLocationFilter = {
    isAllStores: false,
    isMultiStore: false,
    selectedLocations: ['PH002-MOA'],
    locationLabel: 'PH002-MOA',
  };
  const coverage = { minDate: '2026-01-01', maxDate: '2026-12-14' };

  // Aggregate multi-month ALL STORES -> allowed
  const aggPlan = resolveQueryPlan('2026-01-01', '2026-12-14', coverage);
  assert.equal(checkRawAllStoresGuardrail(aggPlan, allStores, 'dbo.agg_daily_menuitem', coverage), null);

  // Raw 31 days ALL STORES -> allowed
  const raw31 = resolveQueryPlan('2025-01-01', '2025-01-31', coverage);
  assert.equal(checkRawAllStoresGuardrail(raw31, allStores, 'dbo.agg_daily_menuitem', coverage), null);

  // Raw 32 days ALL STORES -> blocked with backfill hint
  const raw32 = resolveQueryPlan('2025-01-01', '2025-02-01', coverage);
  const blocked = checkRawAllStoresGuardrail(raw32, allStores, 'dbo.agg_daily_menuitem', coverage);
  assert.ok(blocked && /31 days/.test(blocked) && /usp_Backfill_agg_daily_menuitem/.test(blocked));

  // Raw 60 days single store -> allowed
  const raw60 = resolveQueryPlan('2025-01-01', '2025-03-01', coverage);
  assert.equal(checkRawAllStoresGuardrail(raw60, singleStore, 'dbo.agg_daily_menuitem', coverage), null);

  // Check-details guardrail: >31 days ALL STORES blocked, <=31 days or single store allowed
  assert.equal(checkAllStoresCheckDetailsGuardrail(allStores, '2026-01-01', '2026-01-31'), null);
  assert.ok(checkAllStoresCheckDetailsGuardrail(allStores, '2026-01-01', '2026-02-01'));
  assert.equal(checkAllStoresCheckDetailsGuardrail(singleStore, '2026-01-01', '2026-06-30'), null);
});

test('shiftIsoDateByYears clamps Feb 29 leap dates cleanly across leap and non-leap years', () => {
  assert.equal(shiftIsoDateByYears('2024-02-29', -1), '2023-02-28');
  assert.equal(shiftIsoDateByYears('2024-02-29', -4), '2020-02-29');
  assert.equal(shiftIsoDateByYears('2024-02-29', 1), '2025-02-28');
  assert.equal(shiftIsoDateByYears('2026-03-15', -2), '2024-03-15');

  assert.equal(computeGrowthPct(150, 100), 50);
  assert.equal(computeGrowthPct(100, 0), null);
});

test('parseStoreScope and RBAC location filters normalize and enforce store boundaries', () => {
  assert.deepEqual(parseStoreScope(''), { storeScope: 'ALL', storeNames: [] });
  assert.deepEqual(parseStoreScope('ALL'), { storeScope: 'ALL', storeNames: [] });
  assert.deepEqual(parseStoreScope('PH002-MOA, ph002-moa, PH005-BGC , ALL'), {
    storeScope: 'PH002-MOA, PH005-BGC',
    storeNames: ['PH002-MOA', 'PH005-BGC'],
  });
  assert.deepEqual(parseStoreScope(['PH002-MOA', 'PH005-BGC', 'PH002-MOA']), {
    storeScope: 'PH002-MOA, PH005-BGC',
    storeNames: ['PH002-MOA', 'PH005-BGC'],
  });

  // Area Manager requesting ALL is narrowed to allowed stores only
  const allSel = resolveLocationSelection({ locationNames: [] })!;
  assert.equal(allSel.isAllStores, true);
  const { request: amReq, params: amParams } = createMockSqlRequest();
  const amSql = applyLocationFilterSql(amReq, allSel, ['PH002-MOA', 'PH005-BGC'], 'a.locationname');
  assert.equal(amSql, 'AND a.locationname IN (@scopeStore0,@scopeStore1)');
  assert.deepEqual(
    amParams.map((p) => p.value),
    ['PH002-MOA', 'PH005-BGC'],
  );

  // Scoped user requesting an unauthorized store gets denied with AND 1 = 0
  const unauthSel = resolveLocationSelection({ locationNames: ['PH999-OTHER'] })!;
  const { request: denyReq } = createMockSqlRequest();
  assert.equal(
    applyLocationFilterSql(denyReq, unauthSel, ['PH002-MOA'], 'a.locationname'),
    'AND 1 = 0',
  );
});

test('applyPromoFilterSql binds typed numeric params without CAST and skips invalid numeric codes', () => {
  assert.deepEqual(parsePromoItemNumbers({ itemNumbers: ['9711078', 'ALL', '9711078', ' 9711079 '] }), [
    '9711078',
    '9711079',
  ]);

  // Numeric raw column -> no CAST(), bound as sql.Int
  const { request: numReq, params: numParams } = createMockSqlRequest();
  const numSql = applyPromoFilterSql(numReq, ['9711078', '9711079'], '', 'd', {
    itemCol: 'ITEMNUMBER',
    numericItemNumber: true,
  });
  assert.equal(numSql, 'AND d.ITEMNUMBER IN (@promoItem0, @promoItem1)');
  assert.equal(numSql.includes('CAST'), false);
  assert.deepEqual(
    numParams.map((p) => ({ name: p.name, type: p.type, value: p.value })),
    [
      { name: 'promoItem0', type: sql.Int, value: 9711078 },
      { name: 'promoItem1', type: sql.Int, value: 9711079 },
    ],
  );

  // Non-numeric code against numeric column -> safe AND 1 = 0 (no SQL conversion crash)
  const { request: badNumReq } = createMockSqlRequest();
  assert.equal(
    applyPromoFilterSql(badNumReq, ['ABC-NOT-INT'], '', 'd', {
      itemCol: 'ITEMNUMBER',
      numericItemNumber: true,
    }),
    'AND 1 = 0',
  );

  // Aggregate VARCHAR column -> no CAST(), bound as VarChar(50)
  const { request: aggReq } = createMockSqlRequest();
  const aggSql = applyPromoFilterSql(aggReq, ['9711078'], '', 'a', {
    itemCol: 'itemnumber',
    numericItemNumber: false,
  });
  assert.equal(aggSql, 'AND a.itemnumber IN (@promoItem0)');
});

test('sanitizePromotionsError hides raw SQL details and maps ETIMEOUT to HTTP 504', () => {
  const timeoutRes = sanitizePromotionsError('Promotion summary', {
    code: 'ETIMEOUT',
    message: 'Timeout: Request failed to complete in 60000ms',
  });
  assert.equal(timeoutRes.status, 504);
  assert.match(timeoutRes.error, /timed out/i);
  assert.equal(timeoutRes.error.includes('60000ms'), false);

  const genericRes = sanitizePromotionsError(
    'Promotion summary',
    new Error("Invalid column name 'secret_internal_col' on dbo.dts_details"),
  );
  assert.equal(genericRes.status, 500);
  assert.equal(genericRes.error.includes('secret_internal_col'), false);
  assert.equal(genericRes.error.includes('dts_details'), false);
});
