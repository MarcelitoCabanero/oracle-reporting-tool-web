import * as XLSX from 'xlsx';
import {
  MONTH_OPTIONS,
  type DailyBudgetResponse,
  type OverviewResponse,
  type RateVersion,
  type StorePlantillaResponse,
  type StoreRateConfig,
  type WageTier,
} from './manpowerBudgetApi';

function safeFilePart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'export';
}

function pctNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${(val * 100).toFixed(2)}%`;
}

export function exportOverviewToExcel(data: OverviewResponse): void {
  const monthLabel =
    MONTH_OPTIONS.find((m) => m.value === data.month)?.label ?? String(data.month);
  const rows: Array<Array<string | number>> = [
    ['J.CO Donuts & Coffee Philippines — Manpower Budget Overview'],
    [`Period: ${monthLabel} ${data.year}`],
    [],
    [
      'Store',
      'Ref',
      'Wage Tier',
      'Target CS %',
      'Plantilla HC',
      'Existing HC',
      'Gap (Exist - Pl)',
      'Plantilla Monthly Cost (PHP)',
      'Existing Monthly Cost (PHP)',
      'MTD Matched Labor (PHP)',
      'MTD Matched Sales (PHP)',
      'MTD CS %',
      'CS Status',
      'Encoded / Sales Days',
      'Unencoded Sales Days',
      'Exceeds Plantilla Cells',
    ],
    ...data.stores.map((s) => [
      s.locationName,
      s.orgLocationRef,
      s.tierCode,
      pctNum(s.targetCsPct),
      s.plantillaHc,
      s.existingHc,
      s.headcountGap,
      s.plantillaMonthlyCost,
      s.existingMonthlyCost,
      s.matchedCsPhp,
      s.matchedNetSales,
      pctNum(s.mtdCsPct),
      s.mtdCsStatus,
      `${s.encodedSalesDays} / ${s.totalSalesDays}`,
      s.unencodedSalesDays,
      s.exceedsPlantillaCells,
    ]),
    [],
    [
      'TOTAL',
      `${data.totals.storeCount} Stores`,
      '',
      '',
      data.totals.plantillaHc,
      data.totals.existingHc,
      data.totals.headcountGap,
      data.totals.plantillaMonthlyCost,
      data.totals.existingMonthlyCost,
      data.totals.matchedCsPhp,
      data.totals.matchedNetSales,
      pctNum(data.totals.blendedMtdCsPct),
      '',
      '',
      data.totals.storesWithUnencodedDays,
      data.totals.storesExceedingPlantilla,
    ],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 22 }, { wch: 10 }, { wch: 12 }, { wch: 11 }, { wch: 12 }, { wch: 12 },
    { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 20 }, { wch: 20 }, { wch: 11 },
    { wch: 10 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Overview Rollup');
  XLSX.writeFile(wb, `Manpower_Overview_${data.year}_${String(data.month).padStart(2, '0')}.xlsx`);
}

export function exportPlantillaToExcel(data: StorePlantillaResponse): void {
  const wb = XLSX.utils.book_new();

  const plantillaRows: Array<Array<string | number>> = [
    ['STORE:', data.locationName, 'Wage Tier:', data.tierName, 'Effective:', data.effectiveFrom],
    [
      'Working Days/Mo:',
      data.workingDaysPerMonth,
      'Paid Hrs/Day:',
      data.paidHoursPerDay,
      'Target CS %:',
      pctNum(data.targetCsPct),
    ],
    [],
    [
      'Position',
      'Pay Basis',
      'Daily Rate (PHP)',
      'Monthly Rate (PHP)',
      'Plantilla',
      'No. of Existing Employees',
      'Gap (Exist - Pl)',
      'Plantilla Cost (PHP)',
      'Existing Cost (PHP)',
      'Remarks',
    ],
    ...data.rows.map((r) => [
      r.positionName,
      r.payBasis,
      r.dailyRate,
      r.monthlyCost,
      r.plantillaCount,
      r.existingCount,
      r.gap,
      r.plantillaMonthlyCost,
      r.existingMonthlyCost,
      r.remarks,
    ]),
    [
      'TOTAL',
      '',
      '',
      '',
      data.totals.plantillaCount,
      data.totals.existingCount,
      data.totals.gap,
      data.totals.plantillaMonthlyCost,
      data.totals.existingMonthlyCost,
      '',
    ],
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(plantillaRows);
  ws1['!cols'] = [
    { wch: 24 }, { wch: 10 }, { wch: 15 }, { wch: 17 }, { wch: 11 },
    { wch: 22 }, { wch: 15 }, { wch: 19 }, { wch: 19 }, { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'Plantilla');

  const monthlyRows: Array<Array<string | number>> = [
    [`${data.locationName} — ${data.year} Monthly CS % (Actual POS Net Sales)`],
    [],
    ['Month', 'Actual Net Sales (PHP)', 'Existing Cost CS %', 'Plantilla Cost CS %', 'Status'],
    ...data.monthlyCs.map((m) => [
      m.label,
      m.actualNetSales,
      pctNum(m.existingCsPct),
      pctNum(m.plantillaCsPct),
      m.existingCsStatus,
    ]),
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(monthlyRows);
  ws2['!cols'] = [{ wch: 10 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws2, `CS % ${data.year}`);

  XLSX.writeFile(wb, `Plantilla_${safeFilePart(data.locationName)}_${data.year}.xlsx`);
}

export function exportDailyBudgetToExcel(data: DailyBudgetResponse): void {
  const monthLabel =
    MONTH_OPTIONS.find((m) => m.value === data.summary.month)?.label ??
    String(data.summary.month);

  const headerTop: string[] = ['Day', 'Date', 'TOTAL', '', '', 'ACTUAL'];
  const headerSub: string[] = ['', '', 'CS (PHP)', 'CS %', 'MH', 'NET SALES'];

  for (const pos of data.positions) {
    headerTop.push(pos.positionName.toUpperCase(), '', '', '');
    headerSub.push('CS (PHP)', 'CS %', 'MH', 'MR');
  }
  headerTop.push('Source', 'Remarks');
  headerSub.push('', '');

  const bodyRows: Array<Array<string | number>> = data.days.map((d) => {
    const row: Array<string | number> = [
      d.dayNum,
      d.budgetDate,
      d.totalCsPhp,
      pctNum(d.csPct),
      d.totalMh,
      d.actualNetSales,
    ];
    for (const pos of data.positions) {
      const cell = d.cells[pos.positionCode];
      const csPhp = cell?.csPhp ?? 0;
      const cellCsPct = d.actualNetSales > 0 && csPhp > 0 ? csPhp / d.actualNetSales : null;
      row.push(csPhp, pctNum(cellCsPct), cell?.manHours ?? 0, cell?.headcountMr ?? 0);
    }
    row.push(d.primarySourceApp ?? '', d.remarks);
    return row;
  });

  const posTotalMap = new Map(data.positionTotals.map((p) => [p.positionCode, p]));
  const totalRow: Array<string | number> = [
    'TOTAL',
    `${data.summary.encodedSalesDays}/${data.summary.totalSalesDays} sales days`,
    data.summary.fullMonthScheduledCsPhp,
    pctNum(data.summary.mtdCsPct),
    data.summary.fullMonthMh,
    data.summary.totalActualNetSales,
  ];
  for (const pos of data.positions) {
    const pt = posTotalMap.get(pos.positionCode);
    const totalCs = pt?.totalCsPhp ?? 0;
    const pct =
      data.summary.totalActualNetSales > 0 && totalCs > 0
        ? totalCs / data.summary.totalActualNetSales
        : null;
    totalRow.push(totalCs, pctNum(pct), pt?.totalMh ?? 0, pt?.totalMr ?? 0);
  }
  totalRow.push('', `Matched MTD CS%: ${pctNum(data.summary.mtdCsPct)}`);

  const aoa: Array<Array<string | number>> = [
    ['J.CO Donuts & Coffee Philippines — Man Hours Budget'],
    [
      `Store: ${data.summary.locationName}`,
      `Period: ${monthLabel} ${data.summary.year}`,
      `Tier: ${data.summary.tierCode}`,
      `Target CS%: ${pctNum(data.summary.targetCsPct)}`,
      `MTD Matched CS%: ${pctNum(data.summary.mtdCsPct)}`,
    ],
    [],
    headerTop,
    headerSub,
    ...bodyRows,
    totalRow,
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Man Hours Budget');
  XLSX.writeFile(
    wb,
    `ManHoursBudget_${safeFilePart(data.summary.locationName)}_${data.summary.year}_${String(
      data.summary.month
    ).padStart(2, '0')}.xlsx`
  );
}

export function exportRateCardToExcel(
  tier: WageTier,
  version: RateVersion,
  storeConfigs: StoreRateConfig[]
): void {
  const wb = XLSX.utils.book_new();

  const rateRows: Array<Array<string | number>> = [
    [`Rate Card — ${tier.tierName} (${tier.tierCode})`],
    [
      'Effective From:',
      version.effectiveFrom,
      'Working Days:',
      version.workingDaysPerMonth,
      'Paid Hrs/Day:',
      version.paidHoursPerDay,
      'Shift Hours (w/ Break):',
      version.shiftHours,
      'Benefits %:',
      pctNum(version.benefitsPct),
      'Agency SC %:',
      pctNum(version.agencyScPct),
    ],
    [],
    [
      'Position',
      'Pay Basis',
      'Basic Rate (PHP)',
      'Allowance (Daily)',
      'Monthly Allowance',
      'Default Transpo (Daily)',
      'Apply Agency SC',
      'Benefits',
      'Agency SC',
      'Daily Rate (PHP)',
      'Hourly Rate (PHP)',
      '26-Day Monthly Cost (PHP)',
    ],
    ...version.lines.map((l) => [
      l.positionName,
      l.payBasis,
      l.basicRate,
      l.positionPremium,
      l.monthlyAllowance,
      l.effectiveTranspoDaily,
      l.applyAgencySc ? 'Yes' : 'No',
      l.benefitsAmount,
      l.agencyScAmount,
      l.dailyRate,
      l.hourlyRate,
      l.monthlyCost,
    ]),
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(rateRows);
  ws1['!cols'] = [
    { wch: 24 }, { wch: 10 }, { wch: 15 }, { wch: 20 }, { wch: 16 }, { wch: 18 },
    { wch: 14 }, { wch: 13 }, { wch: 13 }, { wch: 16 }, { wch: 16 }, { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'Rate Card');

  const storeRows: Array<Array<string | number>> = [
    ['Store', 'Ref', 'Wage Tier', 'Transpo Override (Daily)', 'Target CS %', 'Position Overrides'],
    ...storeConfigs.map((s) => [
      s.locationName,
      s.orgLocationRef,
      s.tierCode,
      s.transpoAllowanceDaily !== null ? s.transpoAllowanceDaily : 'Tier Default',
      pctNum(s.targetCsPct),
      s.overrides.length,
    ]),
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(storeRows);
  ws2['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 14 }, { wch: 22 }, { wch: 12 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Store Config');

  XLSX.writeFile(wb, `RateCard_${safeFilePart(tier.tierCode)}_${version.effectiveFrom}.xlsx`);
}
