import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canEditManpowerData,
  computeMatchedMtdSummary,
  computePositionRate,
  evaluateCsStatus,
  isMonthLockedForDesktop,
  type RateVersionParams,
} from './manpowerMath.js';

const defaultParams: RateVersionParams = {
  workingDaysPerMonth: 26,
  paidHoursPerDay: 8,
  shiftHours: 9,
  benefitsPct: 0.14,
  agencyScPct: 0.1,
  defaultTranspoDaily: 0,
};

test('NCR salaried management rates reconcile exactly with Rate pr hr template', () => {
  const sm = computePositionRate(
    {
      positionCode: 'SM',
      payBasis: 'MONTHLY',
      basicRate: 34300,
      positionPremium: 0,
      monthlyAllowance: 2500,
      applyAgencySc: false,
    },
    defaultParams
  );
  assert.equal(sm.monthlyCost, 41602);
  assert.equal(sm.dailyRate, 1600.08);
  assert.equal(sm.hourlyRate, 200.01);

  const asm = computePositionRate(
    {
      positionCode: 'ASM',
      payBasis: 'MONTHLY',
      basicRate: 27000,
      positionPremium: 0,
      monthlyAllowance: 2000,
      applyAgencySc: false,
    },
    defaultParams
  );
  assert.equal(asm.monthlyCost, 32780);
  assert.equal(asm.dailyRate, 1260.77);
  assert.equal(asm.hourlyRate, 157.6);

  const shm = computePositionRate(
    {
      positionCode: 'SHM',
      payBasis: 'MONTHLY',
      basicRate: 23000,
      positionPremium: 0,
      monthlyAllowance: 1000,
      applyAgencySc: false,
    },
    defaultParams
  );
  assert.equal(shm.monthlyCost, 27220);
  assert.equal(shm.dailyRate, 1046.92);
  assert.equal(shm.hourlyRate, 130.87);

  const mt = computePositionRate(
    {
      positionCode: 'MT',
      payBasis: 'MONTHLY',
      basicRate: 22000,
      positionPremium: 0,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams
  );
  assert.equal(mt.monthlyCost, 27280);
  assert.equal(mt.dailyRate, 1049.23);
  assert.equal(mt.hourlyRate, 131.15);
});

test('NCR, NT3 transpo override, Regional, and Off-Island rates reconcile exactly', () => {
  const tlNcr = computePositionRate(
    {
      positionCode: 'TL_BAKER',
      payBasis: 'DAILY',
      basicRate: 755,
      positionPremium: 84,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams
  );
  assert.equal(tlNcr.dailyRate, 1020.2);
  assert.equal(tlNcr.hourlyRate, 127.53);
  assert.equal(tlNcr.monthlyCost, 26525.2);

  const bakerNcr = computePositionRate(
    {
      positionCode: 'BAKER',
      payBasis: 'DAILY',
      basicRate: 755,
      positionPremium: 34,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams
  );
  assert.equal(bakerNcr.dailyRate, 970.2);
  assert.equal(bakerNcr.monthlyCost, 25225.2);

  const flNcr = computePositionRate(
    {
      positionCode: 'FRONTLINER',
      payBasis: 'DAILY',
      basicRate: 755,
      positionPremium: 0,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams
  );
  assert.equal(flNcr.dailyRate, 936.2);
  assert.equal(flNcr.monthlyCost, 24341.2);

  // NT3 store-wide transpo override (+100/day)
  const tlNt3 = computePositionRate(
    {
      positionCode: 'TL_BAKER',
      payBasis: 'DAILY',
      basicRate: 755,
      positionPremium: 84,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams,
    { transpoAllowanceDaily: 100 }
  );
  assert.equal(tlNt3.dailyRate, 1120.2);
  assert.equal(tlNt3.monthlyCost, 29125.2);

  // Regional (LMC/AVM/DCT): Basic 610 + 137.50 TL premium
  const tlReg = computePositionRate(
    {
      positionCode: 'TL_FL',
      payBasis: 'DAILY',
      basicRate: 610,
      positionPremium: 137.5,
      monthlyAllowance: 0,
      applyAgencySc: true,
    },
    defaultParams
  );
  assert.equal(tlReg.dailyRate, 893.9);
  assert.equal(tlReg.monthlyCost, 23241.4);

  // Off-Island SHM (19000 + 14% + 1000 allowance)
  const shmOff = computePositionRate(
    {
      positionCode: 'SHM',
      payBasis: 'MONTHLY',
      basicRate: 19000,
      positionPremium: 0,
      monthlyAllowance: 1000,
      applyAgencySc: false,
    },
    defaultParams
  );
  assert.equal(shmOff.monthlyCost, 22660);
  assert.equal(shmOff.dailyRate, 871.54);
});

test('Matched-Days MTD CS% fixes the 447% pre-scheduled distortion and flags unencoded sales days', () => {
  // Mirrors version 7.27.26: Day 1 has sales & MR, Days 2-26 have MR only, Day 27 has sales but 0 MR
  const days = [
    { actualNetSales: 230567.23, totalMr: 41, totalCsPhp: 40566.56 },
    ...Array.from({ length: 25 }, () => ({
      actualNetSales: 0,
      totalMr: 40,
      totalCsPhp: 39630.32,
    })),
    { actualNetSales: 150000, totalMr: 0, totalCsPhp: 0 },
  ];

  const summary = computeMatchedMtdSummary(days, 0.15);
  assert.equal(summary.encodedSalesDays, 1);
  assert.equal(summary.totalSalesDays, 2);
  assert.equal(summary.unencodedSalesDays, 1);
  assert.equal(summary.matchedDaysCsPhp, 40566.56);
  assert.equal(summary.matchedDaysNetSales, 230567.23);
  assert.ok(summary.mtdCsPct !== null);
  assert.equal(Number((summary.mtdCsPct * 100).toFixed(2)), 17.59);
  assert.equal(summary.mtdCsStatus, 'BREACH'); // 17.59% > 15% + 1.5%
  assert.equal(summary.fullMonthScheduledCsPhp, 1031324.56);
});

test('CS% threshold bands, desktop month lock, and RBAC edit permissions behave as specified', () => {
  assert.equal(evaluateCsStatus(null, 0.15), 'NA');
  assert.equal(evaluateCsStatus(0.145, 0.15), 'OK');
  assert.equal(evaluateCsStatus(0.16, 0.15), 'WARNING');
  assert.equal(evaluateCsStatus(0.17, 0.15), 'BREACH');

  const today = new Date(Date.UTC(2026, 11, 7)); // Dec 7, 2026
  assert.equal(isMonthLockedForDesktop(2026, 11, null, today), true);
  assert.equal(isMonthLockedForDesktop(2026, 12, null, today), false);
  assert.equal(isMonthLockedForDesktop(2026, 11, false, today), false); // Admin unlock override
  assert.equal(isMonthLockedForDesktop(2026, 12, true, today), true); // Admin early lock override

  assert.equal(canEditManpowerData('admin'), true);
  assert.equal(canEditManpowerData('Area Manager'), true);
  assert.equal(canEditManpowerData('Executive'), false);
  assert.equal(canEditManpowerData('Operation Manager'), false);
  assert.equal(canEditManpowerData('Department'), false);
});
