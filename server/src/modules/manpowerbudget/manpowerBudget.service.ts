import { getPool, sql } from '../../database/db.js';
import { computePositionRate, evaluateCsStatus, round2, type PayBasis } from './manpowerMath.js';

function formatDateOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value);
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

export interface SaveTierInput {
  tierId?: number | null;
  tierCode: string;
  tierName: string;
  description?: string | null;
  isActive?: boolean;
}

export interface RateLinePayload {
  positionCode: string;
  basicRate: number;
  positionPremium: number;
  monthlyAllowance: number;
  applyAgencySc: boolean;
}

export interface SaveRateVersionInput {
  versionId?: number | null;
  tierId: number;
  effectiveFrom: string;
  workingDaysPerMonth: number;
  paidHoursPerDay: number;
  shiftHours: number;
  benefitsPct: number;
  agencyScPct: number;
  defaultTranspoDaily: number;
  notes?: string | null;
  lines: RateLinePayload[];
}

export interface StorePositionOverridePayload {
  positionCode: string;
  basicRateOverride?: number | null;
  premiumOverride?: number | null;
  allowanceOverride?: number | null;
}

export interface SaveStoreConfigInput {
  locationName: string;
  tierId: number;
  transpoAllowanceDaily?: number | null;
  targetCsPct: number;
  overrides?: StorePositionOverridePayload[];
}

export interface PlantillaLinePayload {
  positionCode: string;
  plantillaCount: number;
  existingCount: number;
  remarks?: string | null;
}

export interface DailyEntryPayload {
  budgetDate: string;
  positionCode: string;
  headcountMr: number;
}

export interface DailyRemarkPayload {
  budgetDate: string;
  remarks: string;
}

export async function getOverview(
  year: number,
  month: number,
  allowedStoreNames: string[] | null | undefined
) {
  const pool = await getPool();
  const request = pool.request();
  request.input('Year', sql.Int, year);
  request.input('Month', sql.Int, month);
  request.input(
    'AllowedLocationsJson',
    sql.NVarChar(sql.MAX),
    allowedStoreNames ? JSON.stringify(allowedStoreNames) : null
  );

  const result = await request.execute('dbo.usp_GetManpowerOverview');
  const rows = (result.recordset ?? []).map((r: Record<string, unknown>) => ({
    locationId: Number(r.location_id),
    locationName: String(r.location_name ?? '').trim(),
    orgLocationRef: String(r.org_location_ref ?? '').trim(),
    tierId: Number(r.tier_id),
    tierCode: String(r.tier_code ?? ''),
    tierName: String(r.tier_name ?? ''),
    targetCsPct: Number(r.target_cs_pct ?? 0.15),
    plantillaHc: Number(r.plantilla_hc ?? 0),
    existingHc: Number(r.existing_hc ?? 0),
    headcountGap: Number(r.headcount_gap ?? 0),
    plantillaMonthlyCost: Number(r.plantilla_monthly_cost ?? 0),
    existingMonthlyCost: Number(r.existing_monthly_cost ?? 0),
    matchedCsPhp: Number(r.matched_cs_php ?? 0),
    matchedNetSales: Number(r.matched_net_sales ?? 0),
    scheduledMonthCsPhp: Number(r.scheduled_month_cs_php ?? 0),
    totalActualNetSales: Number(r.total_actual_net_sales ?? 0),
    mtdCsPct: r.mtd_cs_pct !== null && r.mtd_cs_pct !== undefined ? Number(r.mtd_cs_pct) : null,
    mtdCsStatus: String(r.mtd_cs_status ?? 'NA'),
    plantillaExistingCsPct:
      r.plantilla_existing_cs_pct !== null && r.plantilla_existing_cs_pct !== undefined
        ? Number(r.plantilla_existing_cs_pct)
        : null,
    encodedSalesDays: Number(r.encoded_sales_days ?? 0),
    totalSalesDays: Number(r.total_sales_days ?? 0),
    unencodedSalesDays: Number(r.unencoded_sales_days ?? 0),
    exceedsPlantillaCells: Number(r.exceeds_plantilla_cells ?? 0),
  }));

  const totals = rows.reduce(
    (acc, row) => {
      acc.storeCount += 1;
      acc.plantillaHc += row.plantillaHc;
      acc.existingHc += row.existingHc;
      acc.headcountGap += row.headcountGap;
      acc.plantillaMonthlyCost = round2(acc.plantillaMonthlyCost + row.plantillaMonthlyCost);
      acc.existingMonthlyCost = round2(acc.existingMonthlyCost + row.existingMonthlyCost);
      acc.matchedCsPhp = round2(acc.matchedCsPhp + row.matchedCsPhp);
      acc.matchedNetSales = round2(acc.matchedNetSales + row.matchedNetSales);
      acc.scheduledMonthCsPhp = round2(acc.scheduledMonthCsPhp + row.scheduledMonthCsPhp);
      acc.totalActualNetSales = round2(acc.totalActualNetSales + row.totalActualNetSales);
      if (row.unencodedSalesDays > 0) acc.storesWithUnencodedDays += 1;
      if (row.mtdCsStatus === 'BREACH') acc.storesOverTargetCs += 1;
      if (row.exceedsPlantillaCells > 0) acc.storesExceedingPlantilla += 1;
      return acc;
    },
    {
      storeCount: 0,
      plantillaHc: 0,
      existingHc: 0,
      headcountGap: 0,
      plantillaMonthlyCost: 0,
      existingMonthlyCost: 0,
      matchedCsPhp: 0,
      matchedNetSales: 0,
      scheduledMonthCsPhp: 0,
      totalActualNetSales: 0,
      blendedMtdCsPct: null as number | null,
      storesWithUnencodedDays: 0,
      storesOverTargetCs: 0,
      storesExceedingPlantilla: 0,
    }
  );

  totals.blendedMtdCsPct =
    totals.matchedNetSales > 0 ? totals.matchedCsPhp / totals.matchedNetSales : null;

  return { year, month, totals, stores: rows };
}

export async function getRateCardsData(allowedStoreNames: string[] | null | undefined) {
  const pool = await getPool();

  const [posRes, tierRes, verRes, lineRes, storeRes, cfgRes, ovrRes] = await Promise.all([
    pool.request().query(`
      SELECT position_code, position_name, short_label, pay_basis, default_apply_agency_sc, sort_order, is_active
      FROM dbo.manpower_positions
      WHERE is_active = 1
      ORDER BY sort_order ASC
    `),
    pool.request().query(`
      SELECT tier_id, tier_code, tier_name, description, is_active, updated_by, updated_at
      FROM dbo.manpower_wage_tiers
      ORDER BY tier_id ASC
    `),
    pool.request().query(`
      SELECT version_id, tier_id, effective_from, working_days_per_month, paid_hours_per_day,
             shift_hours, benefits_pct, agency_sc_pct, default_transpo_daily, notes, updated_by, updated_at
      FROM dbo.manpower_rate_versions
      ORDER BY tier_id ASC, effective_from DESC
    `),
    pool.request().query(`
      SELECT version_id, position_code, basic_rate, position_premium, monthly_allowance, apply_agency_sc
      FROM dbo.manpower_rate_lines
    `),
    pool.request().query(`
      SELECT DISTINCT LOCATIONID, LTRIM(RTRIM(LOCATIONNAME)) AS LOCATIONNAME, ORGLOCATIONREF
      FROM dbo.dts_location
      WHERE IsActive = 1 AND access = 'Store'
      ORDER BY LOCATIONNAME ASC
    `),
    pool.request().query(`
      SELECT location_name, tier_id, transpo_allowance_daily, target_cs_pct, updated_by, updated_at
      FROM dbo.manpower_store_config
    `),
    pool.request().query(`
      SELECT location_name, position_code, basic_rate_override, premium_override, allowance_override
      FROM dbo.manpower_store_rate_overrides
    `),
  ]);

  const positions = posRes.recordset.map((p: Record<string, unknown>) => ({
    positionCode: String(p.position_code),
    positionName: String(p.position_name),
    shortLabel: String(p.short_label),
    payBasis: String(p.pay_basis) as PayBasis,
    defaultApplyAgencySc: Boolean(p.default_apply_agency_sc),
    sortOrder: Number(p.sort_order),
  }));

  const posMap = new Map(positions.map((p) => [p.positionCode, p]));

  const linesByVersion = new Map<number, Array<Record<string, unknown>>>();
  for (const row of lineRes.recordset as Array<Record<string, unknown>>) {
    const vid = Number(row.version_id);
    const list = linesByVersion.get(vid) ?? [];
    list.push(row);
    linesByVersion.set(vid, list);
  }

  const versions = verRes.recordset.map((v: Record<string, unknown>) => {
    const versionId = Number(v.version_id);
    const params = {
      workingDaysPerMonth: Number(v.working_days_per_month),
      paidHoursPerDay: Number(v.paid_hours_per_day),
      shiftHours: Number(v.shift_hours),
      benefitsPct: Number(v.benefits_pct),
      agencyScPct: Number(v.agency_sc_pct),
      defaultTranspoDaily: Number(v.default_transpo_daily),
    };
    const rawLines = linesByVersion.get(versionId) ?? [];
    const rawMap = new Map(rawLines.map((l) => [String(l.position_code), l]));

    const lines = positions.map((pos) => {
      const rl = rawMap.get(pos.positionCode);
      const computed = computePositionRate(
        {
          positionCode: pos.positionCode,
          payBasis: pos.payBasis,
          basicRate: rl ? Number(rl.basic_rate) : 0,
          positionPremium: rl ? Number(rl.position_premium) : 0,
          monthlyAllowance: rl ? Number(rl.monthly_allowance) : 0,
          applyAgencySc: rl ? Boolean(rl.apply_agency_sc) : pos.defaultApplyAgencySc,
        },
        params
      );
      return {
        ...computed,
        positionName: pos.positionName,
        shortLabel: pos.shortLabel,
        sortOrder: pos.sortOrder,
      };
    });

    return {
      versionId,
      tierId: Number(v.tier_id),
      effectiveFrom: formatDateOnly(v.effective_from),
      ...params,
      notes: v.notes ? String(v.notes) : '',
      updatedBy: v.updated_by ? String(v.updated_by) : null,
      updatedAt: v.updated_at ? String(v.updated_at) : null,
      lines,
    };
  });

  const tiers = tierRes.recordset.map((t: Record<string, unknown>) => ({
    tierId: Number(t.tier_id),
    tierCode: String(t.tier_code),
    tierName: String(t.tier_name),
    description: t.description ? String(t.description) : '',
    isActive: Boolean(t.is_active),
  }));

  const defaultTier = tiers.find((t) => t.tierCode === 'NCR') ?? tiers[0] ?? null;
  const cfgMap = new Map(
    (cfgRes.recordset as Array<Record<string, unknown>>).map((c) => [
      String(c.location_name).trim().toLowerCase(),
      c,
    ])
  );
  const ovrByStore = new Map<string, StorePositionOverridePayload[]>();
  for (const o of ovrRes.recordset as Array<Record<string, unknown>>) {
    const key = String(o.location_name).trim().toLowerCase();
    const list = ovrByStore.get(key) ?? [];
    list.push({
      positionCode: String(o.position_code),
      basicRateOverride: o.basic_rate_override !== null ? Number(o.basic_rate_override) : null,
      premiumOverride: o.premium_override !== null ? Number(o.premium_override) : null,
      allowanceOverride: o.allowance_override !== null ? Number(o.allowance_override) : null,
    });
    ovrByStore.set(key, list);
  }

  const allowedSet = allowedStoreNames
    ? new Set(allowedStoreNames.map((n) => n.trim().toLowerCase()))
    : null;

  const storeConfigs = (storeRes.recordset as Array<Record<string, unknown>>)
    .filter((s) => !allowedSet || allowedSet.has(String(s.LOCATIONNAME).trim().toLowerCase()))
    .map((s) => {
      const locationName = String(s.LOCATIONNAME).trim();
      const key = locationName.toLowerCase();
      const cfg = cfgMap.get(key);
      const tierId = cfg ? Number(cfg.tier_id) : (defaultTier?.tierId ?? 1);
      const tier = tiers.find((t) => t.tierId === tierId) ?? defaultTier;
      return {
        locationId: Number(s.LOCATIONID),
        locationName,
        orgLocationRef: String(s.ORGLOCATIONREF ?? '').trim(),
        tierId,
        tierCode: tier?.tierCode ?? 'NCR',
        tierName: tier?.tierName ?? 'NCR',
        isExplicitlyConfigured: Boolean(cfg),
        transpoAllowanceDaily:
          cfg && cfg.transpo_allowance_daily !== null ? Number(cfg.transpo_allowance_daily) : null,
        targetCsPct: cfg ? Number(cfg.target_cs_pct) : 0.15,
        overrides: (ovrByStore.get(key) ?? []).filter((o) => posMap.has(o.positionCode)),
      };
    });

  return { positions, tiers, versions, storeConfigs };
}

export async function saveWageTier(input: SaveTierInput, updatedBy: string) {
  const pool = await getPool();
  const code = input.tierCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
  const name = input.tierName.trim();
  if (!code || !name) throw new Error('Tier code and name are required.');

  if (input.tierId) {
    await pool
      .request()
      .input('tierId', sql.Int, input.tierId)
      .input('tierCode', sql.VarChar(30), code)
      .input('tierName', sql.VarChar(80), name)
      .input('description', sql.VarChar(200), input.description?.trim() || null)
      .input('isActive', sql.Bit, input.isActive !== false ? 1 : 0)
      .input('updatedBy', sql.VarChar(50), updatedBy)
      .query(`
        UPDATE dbo.manpower_wage_tiers
        SET tier_code = @tierCode,
            tier_name = @tierName,
            description = @description,
            is_active = @isActive,
            updated_by = @updatedBy,
            updated_at = SYSDATETIME()
        WHERE tier_id = @tierId
      `);
    return { tierId: input.tierId };
  }

  const inserted = await pool
    .request()
    .input('tierCode', sql.VarChar(30), code)
    .input('tierName', sql.VarChar(80), name)
    .input('description', sql.VarChar(200), input.description?.trim() || null)
    .input('updatedBy', sql.VarChar(50), updatedBy)
    .query(`
      INSERT INTO dbo.manpower_wage_tiers (tier_code, tier_name, description, is_active, updated_by)
      OUTPUT INSERTED.tier_id
      VALUES (@tierCode, @tierName, @description, 1, @updatedBy)
    `);
  return { tierId: Number(inserted.recordset[0]?.tier_id) };
}

export async function saveRateVersion(input: SaveRateVersionInput, updatedBy: string) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    let versionId = input.versionId ? Number(input.versionId) : null;

    if (versionId) {
      await new sql.Request(tx)
        .input('versionId', sql.Int, versionId)
        .input('effectiveFrom', sql.Date, input.effectiveFrom)
        .input('workingDays', sql.TinyInt, input.workingDaysPerMonth)
        .input('paidHours', sql.Decimal(4, 2), input.paidHoursPerDay)
        .input('shiftHours', sql.Decimal(4, 2), input.shiftHours)
        .input('benefitsPct', sql.Decimal(6, 4), input.benefitsPct)
        .input('agencyScPct', sql.Decimal(6, 4), input.agencyScPct)
        .input('defaultTranspo', sql.Decimal(10, 2), input.defaultTranspoDaily)
        .input('notes', sql.VarChar(250), input.notes?.trim() || null)
        .input('updatedBy', sql.VarChar(50), updatedBy)
        .query(`
          UPDATE dbo.manpower_rate_versions
          SET effective_from = @effectiveFrom,
              working_days_per_month = @workingDays,
              paid_hours_per_day = @paidHours,
              shift_hours = @shiftHours,
              benefits_pct = @benefitsPct,
              agency_sc_pct = @agencyScPct,
              default_transpo_daily = @defaultTranspo,
              notes = @notes,
              updated_by = @updatedBy,
              updated_at = SYSDATETIME()
          WHERE version_id = @versionId
        `);
    } else {
      const ins = await new sql.Request(tx)
        .input('tierId', sql.Int, input.tierId)
        .input('effectiveFrom', sql.Date, input.effectiveFrom)
        .input('workingDays', sql.TinyInt, input.workingDaysPerMonth)
        .input('paidHours', sql.Decimal(4, 2), input.paidHoursPerDay)
        .input('shiftHours', sql.Decimal(4, 2), input.shiftHours)
        .input('benefitsPct', sql.Decimal(6, 4), input.benefitsPct)
        .input('agencyScPct', sql.Decimal(6, 4), input.agencyScPct)
        .input('defaultTranspo', sql.Decimal(10, 2), input.defaultTranspoDaily)
        .input('notes', sql.VarChar(250), input.notes?.trim() || null)
        .input('updatedBy', sql.VarChar(50), updatedBy)
        .query(`
          INSERT INTO dbo.manpower_rate_versions (
            tier_id, effective_from, working_days_per_month, paid_hours_per_day,
            shift_hours, benefits_pct, agency_sc_pct, default_transpo_daily, notes, updated_by
          )
          OUTPUT INSERTED.version_id
          VALUES (
            @tierId, @effectiveFrom, @workingDays, @paidHours,
            @shiftHours, @benefitsPct, @agencyScPct, @defaultTranspo, @notes, @updatedBy
          )
        `);
      versionId = Number(ins.recordset[0]?.version_id);
    }

    for (const line of input.lines) {
      await new sql.Request(tx)
        .input('versionId', sql.Int, versionId)
        .input('positionCode', sql.VarChar(24), line.positionCode)
        .input('basicRate', sql.Decimal(12, 2), line.basicRate)
        .input('positionPremium', sql.Decimal(10, 2), line.positionPremium)
        .input('monthlyAllowance', sql.Decimal(10, 2), line.monthlyAllowance)
        .input('applyAgencySc', sql.Bit, line.applyAgencySc ? 1 : 0)
        .query(`
          MERGE dbo.manpower_rate_lines AS tgt
          USING (SELECT @versionId AS version_id, @positionCode AS position_code) AS src
          ON tgt.version_id = src.version_id AND tgt.position_code = src.position_code
          WHEN MATCHED THEN
            UPDATE SET
              basic_rate = @basicRate,
              position_premium = @positionPremium,
              monthly_allowance = @monthlyAllowance,
              apply_agency_sc = @applyAgencySc
          WHEN NOT MATCHED THEN
            INSERT (version_id, position_code, basic_rate, position_premium, monthly_allowance, apply_agency_sc)
            VALUES (@versionId, @positionCode, @basicRate, @positionPremium, @monthlyAllowance, @applyAgencySc);
        `);
    }

    await tx.commit();
    return { versionId };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function saveStoreConfig(input: SaveStoreConfigInput, updatedBy: string) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    await new sql.Request(tx)
      .input('locationName', sql.VarChar(50), input.locationName.trim())
      .input('tierId', sql.Int, input.tierId)
      .input(
        'transpo',
        sql.Decimal(10, 2),
        input.transpoAllowanceDaily !== undefined && input.transpoAllowanceDaily !== null
          ? input.transpoAllowanceDaily
          : null
      )
      .input('targetCsPct', sql.Decimal(5, 4), input.targetCsPct)
      .input('updatedBy', sql.VarChar(50), updatedBy)
      .query(`
        MERGE dbo.manpower_store_config AS tgt
        USING (SELECT @locationName AS location_name) AS src
        ON tgt.location_name = src.location_name
        WHEN MATCHED THEN
          UPDATE SET
            tier_id = @tierId,
            transpo_allowance_daily = @transpo,
            target_cs_pct = @targetCsPct,
            updated_by = @updatedBy,
            updated_at = SYSDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (location_name, tier_id, transpo_allowance_daily, target_cs_pct, updated_by, updated_at)
          VALUES (@locationName, @tierId, @transpo, @targetCsPct, @updatedBy, SYSDATETIME());
      `);

    if (Array.isArray(input.overrides)) {
      await new sql.Request(tx)
        .input('locationName', sql.VarChar(50), input.locationName.trim())
        .query(`DELETE FROM dbo.manpower_store_rate_overrides WHERE location_name = @locationName`);

      for (const ovr of input.overrides) {
        const hasAny =
          ovr.basicRateOverride !== null && ovr.basicRateOverride !== undefined ||
          ovr.premiumOverride !== null && ovr.premiumOverride !== undefined ||
          ovr.allowanceOverride !== null && ovr.allowanceOverride !== undefined;
        if (!hasAny) continue;

        await new sql.Request(tx)
          .input('locationName', sql.VarChar(50), input.locationName.trim())
          .input('positionCode', sql.VarChar(24), ovr.positionCode)
          .input('basicOvr', sql.Decimal(12, 2), ovr.basicRateOverride ?? null)
          .input('premOvr', sql.Decimal(10, 2), ovr.premiumOverride ?? null)
          .input('allowOvr', sql.Decimal(10, 2), ovr.allowanceOverride ?? null)
          .input('updatedBy', sql.VarChar(50), updatedBy)
          .query(`
            INSERT INTO dbo.manpower_store_rate_overrides (
              location_name, position_code, basic_rate_override, premium_override, allowance_override, updated_by
            )
            VALUES (@locationName, @positionCode, @basicOvr, @premOvr, @allowOvr, @updatedBy)
          `);
      }
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function getStorePlantilla(locationName: string, year: number) {
  const pool = await getPool();

  const [ratesRes, plRes, salesRes] = await Promise.all([
    pool
      .request()
      .input('LocationName', sql.VarChar(50), locationName)
      .input('AsOfDate', sql.Date, null)
      .execute('dbo.usp_GetManpowerEffectiveRates'),
    pool
      .request()
      .input('locationName', sql.VarChar(50), locationName)
      .query(`
        SELECT position_code, plantilla_count, existing_count, remarks, updated_by, updated_at
        FROM dbo.manpower_plantilla
        WHERE location_name = @locationName
      `),
    pool
      .request()
      .input('locationName', sql.VarChar(50), locationName)
      .input('startDate', sql.Date, `${year}-01-01`)
      .input('endDate', sql.Date, `${year}-12-31`)
      .query(`
        IF OBJECT_ID(N'dbo.agg_daily_revenuecenter', N'U') IS NOT NULL
        BEGIN
          SELECT
            MONTH(businessdate) AS sales_month,
            SUM(netsales) AS actual_net_sales
          FROM dbo.agg_daily_revenuecenter
          WHERE locationname = @locationName
            AND businessdate BETWEEN @startDate AND @endDate
          GROUP BY MONTH(businessdate)
          ORDER BY MONTH(businessdate) ASC;
        END
        ELSE
        BEGIN
          SELECT CAST(NULL AS INT) AS sales_month, CAST(0 AS DECIMAL(18,2)) AS actual_net_sales WHERE 1 = 0;
        END
      `),
  ]);

  const plMap = new Map(
    (plRes.recordset as Array<Record<string, unknown>>).map((r) => [String(r.position_code), r])
  );

  const rateRows = (ratesRes.recordset ?? []) as Array<Record<string, unknown>>;
  const firstRate = rateRows[0];

  const rows = rateRows.map((r) => {
    const positionCode = String(r.position_code);
    const pl = plMap.get(positionCode);
    const plantillaCount = pl ? Number(pl.plantilla_count) : 0;
    const existingCount = pl ? Number(pl.existing_count) : 0;
    const monthlyCost = Number(r.monthly_cost ?? 0);
    const dailyRate = Number(r.daily_rate ?? 0);
    const hourlyRate = Number(r.hourly_rate ?? 0);

    return {
      positionCode,
      positionName: String(r.position_name),
      shortLabel: String(r.short_label),
      payBasis: String(r.pay_basis) as PayBasis,
      sortOrder: Number(r.sort_order),
      dailyRate,
      hourlyRate,
      monthlyCost,
      hasPositionOverride: Boolean(r.has_position_override),
      plantillaCount,
      existingCount,
      gap: existingCount - plantillaCount,
      plantillaMonthlyCost: round2(plantillaCount * monthlyCost),
      existingMonthlyCost: round2(existingCount * monthlyCost),
      remarks: pl?.remarks ? String(pl.remarks) : '',
      updatedBy: pl?.updated_by ? String(pl.updated_by) : null,
      updatedAt: pl?.updated_at ? String(pl.updated_at) : null,
    };
  });

  const totals = rows.reduce(
    (acc, r) => {
      acc.plantillaCount += r.plantillaCount;
      acc.existingCount += r.existingCount;
      acc.gap += r.gap;
      acc.plantillaMonthlyCost = round2(acc.plantillaMonthlyCost + r.plantillaMonthlyCost);
      acc.existingMonthlyCost = round2(acc.existingMonthlyCost + r.existingMonthlyCost);
      return acc;
    },
    {
      plantillaCount: 0,
      existingCount: 0,
      gap: 0,
      plantillaMonthlyCost: 0,
      existingMonthlyCost: 0,
    }
  );

  const targetCsPct = firstRate ? Number(firstRate.target_cs_pct ?? 0.15) : 0.15;
  const salesByMonth = new Map<number, number>();
  for (const s of (salesRes.recordset ?? []) as Array<Record<string, unknown>>) {
    salesByMonth.set(Number(s.sales_month), Number(s.actual_net_sales ?? 0));
  }

  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const monthlyCs = monthNames.map((label, idx) => {
    const month = idx + 1;
    const actualNetSales = round2(salesByMonth.get(month) ?? 0);
    const existingCsPct =
      actualNetSales > 0 && totals.existingMonthlyCost > 0
        ? totals.existingMonthlyCost / actualNetSales
        : null;
    const plantillaCsPct =
      actualNetSales > 0 && totals.plantillaMonthlyCost > 0
        ? totals.plantillaMonthlyCost / actualNetSales
        : null;
    return {
      month,
      label,
      actualNetSales,
      existingCsPct,
      existingCsStatus: evaluateCsStatus(existingCsPct, targetCsPct),
      plantillaCsPct,
    };
  });

  return {
    locationName,
    year,
    tierId: firstRate ? Number(firstRate.tier_id) : null,
    tierCode: firstRate ? String(firstRate.tier_code) : 'NCR',
    tierName: firstRate ? String(firstRate.tier_name) : 'NCR',
    effectiveFrom: firstRate ? formatDateOnly(firstRate.effective_from) : '',
    workingDaysPerMonth: firstRate ? Number(firstRate.working_days_per_month) : 26,
    paidHoursPerDay: firstRate ? Number(firstRate.paid_hours_per_day) : 8,
    shiftHours: firstRate ? Number(firstRate.shift_hours) : 9,
    effectiveTranspoDaily: firstRate ? Number(firstRate.effective_transpo_daily) : 0,
    targetCsPct,
    rows,
    totals,
    monthlyCs,
  };
}

export async function saveStorePlantilla(
  locationName: string,
  rows: PlantillaLinePayload[],
  updatedBy: string
) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    for (const row of rows) {
      const plantillaCount = Math.max(0, Math.floor(Number(row.plantillaCount) || 0));
      const existingCount = Math.max(0, Math.floor(Number(row.existingCount) || 0));
      const remarks = row.remarks?.trim() ? row.remarks.trim().slice(0, 150) : null;

      await new sql.Request(tx)
        .input('locationName', sql.VarChar(50), locationName.trim())
        .input('positionCode', sql.VarChar(24), row.positionCode)
        .input('plantillaCount', sql.Int, plantillaCount)
        .input('existingCount', sql.Int, existingCount)
        .input('remarks', sql.VarChar(150), remarks)
        .input('updatedBy', sql.VarChar(50), updatedBy)
        .query(`
          MERGE dbo.manpower_plantilla AS tgt
          USING (SELECT @locationName AS location_name, @positionCode AS position_code) AS src
          ON tgt.location_name = src.location_name AND tgt.position_code = src.position_code
          WHEN MATCHED THEN
            UPDATE SET
              plantilla_count = @plantillaCount,
              existing_count = @existingCount,
              remarks = @remarks,
              updated_by = @updatedBy,
              updated_at = SYSDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (location_name, position_code, plantilla_count, existing_count, remarks, updated_by, updated_at)
            VALUES (@locationName, @positionCode, @plantillaCount, @existingCount, @remarks, @updatedBy, SYSDATETIME());
        `);
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function getDailyBudget(locationName: string, year: number, month: number) {
  const pool = await getPool();
  const [posRes, spRes] = await Promise.all([
    pool.request().query(`
      SELECT position_code, position_name, short_label, pay_basis, sort_order
      FROM dbo.manpower_positions
      WHERE is_active = 1
      ORDER BY sort_order ASC
    `),
    pool
      .request()
      .input('LocationName', sql.VarChar(50), locationName)
      .input('Year', sql.Int, year)
      .input('Month', sql.Int, month)
      .execute('dbo.usp_GetManpowerDailyBudget'),
  ]);

  const recordsets = spRes.recordsets as Array<Array<Record<string, unknown>>>;
  const cellsRaw = recordsets[0] ?? [];
  const daysRaw = recordsets[1] ?? [];
  const summaryRaw = (recordsets[2] ?? [])[0] ?? {};
  const posTotalsRaw = recordsets[3] ?? [];

  const positions = posRes.recordset.map((p: Record<string, unknown>) => ({
    positionCode: String(p.position_code),
    positionName: String(p.position_name),
    shortLabel: String(p.short_label),
    payBasis: String(p.pay_basis) as PayBasis,
    sortOrder: Number(p.sort_order),
  }));

  const cellsByDay = new Map<
    number,
    Record<
      string,
      {
        headcountMr: number;
        shiftHours: number;
        manHours: number;
        dailyRate: number;
        csPhp: number;
        plantillaCount: number;
        existingCount: number;
        exceedsPlantilla: boolean;
        sourceApp: string | null;
      }
    >
  >();

  for (const c of cellsRaw) {
    const dayNum = Number(c.day_num);
    const map = cellsByDay.get(dayNum) ?? {};
    map[String(c.position_code)] = {
      headcountMr: Number(c.headcount_mr ?? 0),
      shiftHours: Number(c.shift_hours ?? 9),
      manHours: Number(c.man_hours ?? 0),
      dailyRate: Number(c.daily_rate ?? 0),
      csPhp: Number(c.cs_php ?? 0),
      plantillaCount: Number(c.plantilla_count ?? 0),
      existingCount: Number(c.existing_count ?? 0),
      exceedsPlantilla: Boolean(c.exceeds_plantilla),
      sourceApp: c.source_app ? String(c.source_app) : null,
    };
    cellsByDay.set(dayNum, map);
  }

  const days = daysRaw.map((d) => {
    const dayNum = Number(d.day_num);
    return {
      dayNum,
      budgetDate: formatDateOnly(d.budget_date),
      actualNetSales: Number(d.actual_net_sales ?? 0),
      totalMr: Number(d.total_mr ?? 0),
      totalMh: Number(d.total_mh ?? 0),
      totalCsPhp: Number(d.total_cs_php ?? 0),
      csPct: d.cs_pct !== null && d.cs_pct !== undefined ? Number(d.cs_pct) : null,
      csStatus: String(d.cs_status ?? 'NA'),
      isUnencodedSalesDay: Boolean(d.is_unencoded_sales_day),
      exceedsPlantillaCount: Number(d.exceeds_plantilla_count ?? 0),
      primarySourceApp: d.primary_source_app ? String(d.primary_source_app) : null,
      remarks: d.remarks ? String(d.remarks) : '',
      cells: cellsByDay.get(dayNum) ?? {},
    };
  });

  const positionTotals = posTotalsRaw.map((pt) => ({
    positionCode: String(pt.position_code),
    totalMr: Number(pt.total_mr ?? 0),
    totalMh: Number(pt.total_mh ?? 0),
    totalCsPhp: Number(pt.total_cs_php ?? 0),
    plantillaCount: Number(pt.plantilla_count ?? 0),
    existingCount: Number(pt.existing_count ?? 0),
    isOver26Mandays: Boolean(pt.is_over_26_mandays),
    isUnderEncodedMandays: Boolean(pt.is_under_encoded_mandays),
  }));

  const summary = {
    locationName: String(summaryRaw.location_name ?? locationName),
    year: Number(summaryRaw.budget_year ?? year),
    month: Number(summaryRaw.budget_month ?? month),
    tierId: Number(summaryRaw.tier_id ?? 0),
    tierCode: String(summaryRaw.tier_code ?? 'NCR'),
    tierName: String(summaryRaw.tier_name ?? 'NCR'),
    targetCsPct: Number(summaryRaw.target_cs_pct ?? 0.15),
    isLockedForDesktop: Boolean(summaryRaw.is_locked_for_desktop),
    lockOverride:
      summaryRaw.lock_override !== null && summaryRaw.lock_override !== undefined
        ? Boolean(summaryRaw.lock_override)
        : null,
    lockReason: summaryRaw.lock_reason ? String(summaryRaw.lock_reason) : null,
    matchedDaysCsPhp: Number(summaryRaw.matched_days_cs_php ?? 0),
    matchedDaysNetSales: Number(summaryRaw.matched_days_net_sales ?? 0),
    mtdCsPct:
      summaryRaw.mtd_cs_pct !== null && summaryRaw.mtd_cs_pct !== undefined
        ? Number(summaryRaw.mtd_cs_pct)
        : null,
    mtdCsStatus: String(summaryRaw.mtd_cs_status ?? 'NA'),
    fullMonthScheduledCsPhp: Number(summaryRaw.full_month_scheduled_cs_php ?? 0),
    fullMonthMh: Number(summaryRaw.full_month_mh ?? 0),
    totalActualNetSales: Number(summaryRaw.total_actual_net_sales ?? 0),
    encodedSalesDays: Number(summaryRaw.encoded_sales_days ?? 0),
    totalSalesDays: Number(summaryRaw.total_sales_days ?? 0),
    unencodedSalesDays: Number(summaryRaw.unencoded_sales_days ?? 0),
    exceedsPlantillaCells: Number(summaryRaw.exceeds_plantilla_cells ?? 0),
  };

  return { positions, summary, days, positionTotals };
}

export async function saveDailyBudgetMonth(
  locationName: string,
  year: number,
  month: number,
  entries: DailyEntryPayload[],
  remarks: DailyRemarkPayload[],
  updatedBy: string
) {
  const pool = await getPool();
  await pool
    .request()
    .input('LocationName', sql.VarChar(50), locationName.trim())
    .input('Year', sql.Int, year)
    .input('Month', sql.Int, month)
    .input('EntriesJson', sql.NVarChar(sql.MAX), JSON.stringify(entries))
    .input('RemarksJson', sql.NVarChar(sql.MAX), JSON.stringify(remarks))
    .input('SourceApp', sql.VarChar(20), 'web')
    .input('UpdatedBy', sql.VarChar(50), updatedBy)
    .execute('dbo.usp_SaveManpowerDailyMonth');
}

export async function copyPreviousMonthDailyBudget(
  locationName: string,
  targetYear: number,
  targetMonth: number,
  updatedBy: string
) {
  const prevMonth = targetMonth === 1 ? 12 : targetMonth - 1;
  const prevYear = targetMonth === 1 ? targetYear - 1 : targetYear;
  const prevStart = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`;
  const prevEndDate = new Date(Date.UTC(prevYear, prevMonth, 0));
  const prevEnd = formatDateOnly(prevEndDate);
  const targetDaysCount = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();

  const pool = await getPool();
  const prevRes = await pool
    .request()
    .input('locationName', sql.VarChar(50), locationName.trim())
    .input('prevStart', sql.Date, prevStart)
    .input('prevEnd', sql.Date, prevEnd)
    .query(`
      SELECT DAY(budget_date) AS day_num, position_code, headcount_mr
      FROM dbo.manpower_daily_budget
      WHERE location_name = @locationName
        AND budget_date BETWEEN @prevStart AND @prevEnd
        AND headcount_mr > 0
    `);

  const entries: DailyEntryPayload[] = [];
  for (const r of prevRes.recordset as Array<Record<string, unknown>>) {
    const dayNum = Number(r.day_num);
    if (dayNum > targetDaysCount) continue;
    const budgetDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    entries.push({
      budgetDate,
      positionCode: String(r.position_code),
      headcountMr: Number(r.headcount_mr),
    });
  }

  if (entries.length === 0) {
    return { copiedCells: 0, sourceYear: prevYear, sourceMonth: prevMonth };
  }

  await saveDailyBudgetMonth(locationName, targetYear, targetMonth, entries, [], updatedBy);
  return { copiedCells: entries.length, sourceYear: prevYear, sourceMonth: prevMonth };
}

export async function setMonthLockOverride(
  locationName: string,
  year: number,
  month: number,
  isLocked: boolean | null,
  reason: string | null,
  updatedBy: string
) {
  const pool = await getPool();
  if (isLocked === null) {
    await pool
      .request()
      .input('locationName', sql.VarChar(50), locationName.trim())
      .input('year', sql.SmallInt, year)
      .input('month', sql.TinyInt, month)
      .query(`
        DELETE FROM dbo.manpower_month_locks
        WHERE location_name = @locationName AND budget_year = @year AND budget_month = @month
      `);
    return;
  }

  await pool
    .request()
    .input('locationName', sql.VarChar(50), locationName.trim())
    .input('year', sql.SmallInt, year)
    .input('month', sql.TinyInt, month)
    .input('isLocked', sql.Bit, isLocked ? 1 : 0)
    .input('reason', sql.VarChar(200), reason?.trim() || null)
    .input('updatedBy', sql.VarChar(50), updatedBy)
    .query(`
      MERGE dbo.manpower_month_locks AS tgt
      USING (SELECT @locationName AS location_name, @year AS budget_year, @month AS budget_month) AS src
      ON tgt.location_name = src.location_name
         AND tgt.budget_year = src.budget_year
         AND tgt.budget_month = src.budget_month
      WHEN MATCHED THEN
        UPDATE SET
          is_locked = @isLocked,
          reason = @reason,
          updated_by = @updatedBy,
          updated_at = SYSDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (location_name, budget_year, budget_month, is_locked, reason, updated_by, updated_at)
        VALUES (@locationName, @year, @month, @isLocked, @reason, @updatedBy, SYSDATETIME());
    `);
}
