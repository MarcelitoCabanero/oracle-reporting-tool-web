import { sql } from '../../database/db.js';

export interface PromoSkuCampaignTag {
  tagId: number;
  itemNumber: string;
  campaignName: string;
  dateFrom: string | null;
  dateTo: string | null;
  /** 'ALL' or comma-separated LOCATIONNAME values */
  storeScope: string;
  /** Parsed list of participating LOCATIONNAME values; empty array means ALL STORES */
  storeNames: string[];
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

let promoSkuTagsTableEnsured = false;
let ensurePromoSkuTagsPromise: Promise<void> | null = null;

function formatDateOnly(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value).trim();
  if (!str) return null;
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

export function parseStoreScope(raw: unknown): { storeScope: string; storeNames: string[] } {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const entry of raw) {
      const trimmed = String(entry ?? '').trim();
      if (!trimmed || trimmed.toUpperCase() === 'ALL') continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(trimmed);
      }
    }
    return {
      storeScope: names.length > 0 ? names.join(', ') : 'ALL',
      storeNames: names,
    };
  }

  const str = String(raw ?? '').trim();
  if (!str || str.toUpperCase() === 'ALL') {
    return { storeScope: 'ALL', storeNames: [] };
  }
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of str.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.toUpperCase() === 'ALL') continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      names.push(trimmed);
    }
  }
  return {
    storeScope: names.length > 0 ? names.join(', ') : 'ALL',
    storeNames: names,
  };
}

async function createPromoSkuTagsTableV2(
  tx: sql.Transaction,
  tableName = 'tbl_promo_sku_tags',
  pkName = 'PK_tbl_promo_sku_tags',
  createIndex = true,
): Promise<void> {
  const indexSql = createIndex
    ? `
    CREATE NONCLUSTERED INDEX IX_tbl_promo_sku_tags_item_dates
      ON dbo.${tableName} (ItemNumber, IsActive, DateFrom, DateTo);`
    : '';
  await new sql.Request(tx).query(`
    CREATE TABLE dbo.${tableName} (
      TagID        INT IDENTITY(1,1) NOT NULL,
      ItemNumber   VARCHAR(50)       NOT NULL,
      CampaignName NVARCHAR(150)     NOT NULL,
      DateFrom     DATE              NULL,
      DateTo       DATE              NULL,
      StoreScope   NVARCHAR(1000)    NOT NULL CONSTRAINT DF_${tableName}_StoreScope DEFAULT (N'ALL'),
      Notes        NVARCHAR(500)     NOT NULL CONSTRAINT DF_${tableName}_Notes DEFAULT (N''),
      IsActive     BIT               NOT NULL CONSTRAINT DF_${tableName}_IsActive DEFAULT (1),
      UpdatedBy    VARCHAR(100)      NULL,
      UpdatedAt    DATETIME          NOT NULL CONSTRAINT DF_${tableName}_UpdatedAt DEFAULT (GETDATE()),
      CONSTRAINT ${pkName} PRIMARY KEY CLUSTERED (TagID)
    );
    ${indexSql}
  `);
}

async function seedDefaultPromoSkuTags(
  tx: sql.Transaction,
  tableName = 'tbl_promo_sku_tags',
): Promise<void> {
  await new sql.Request(tx).query(`
    INSERT INTO dbo.${tableName} (ItemNumber, CampaignName, DateFrom, DateTo, StoreScope, Notes, UpdatedBy)
    VALUES
      ('9711078', N'Higalaay Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetA SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
      ('9711078', N'Dinagyang Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetA SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
      ('9711079', N'Higalaay Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetB SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
      ('9711079', N'Dinagyang Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetB SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
      ('9811107', N'Festival / Regional Tie-up Promo', NULL, NULL, N'ALL', N'Generic J.Coffee Promo SKU — add specific campaign runs with dates & stores as promos launch.', 'system');
  `);
}

/**
 * Ensures dbo.tbl_promo_sku_tags exists in the campaign-run schema (TagID PK)
 * and upgrades the earlier single-row-per-ItemNumber schema atomically inside
 * a single SQL transaction. Caches the in-flight promise to prevent concurrent races.
 */
export async function ensurePromoSkuTagsTable(pool: sql.ConnectionPool): Promise<void> {
  if (promoSkuTagsTableEnsured) return;
  if (ensurePromoSkuTagsPromise) return ensurePromoSkuTagsPromise;

  ensurePromoSkuTagsPromise = (async () => {
    const probe = await pool.request().query(`
      SELECT
        CASE WHEN OBJECT_ID('dbo.tbl_promo_sku_tags', 'U') IS NOT NULL THEN 1 ELSE 0 END AS tableExists,
        CASE WHEN COL_LENGTH('dbo.tbl_promo_sku_tags', 'TagID') IS NOT NULL THEN 1 ELSE 0 END AS hasTagId
    `);

    const row = probe.recordset[0] ?? {};
    const tableExists = Boolean(row.tableExists);
    const hasTagId = Boolean(row.hasTagId);

    if (!tableExists) {
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await createPromoSkuTagsTableV2(tx);
        await seedDefaultPromoSkuTags(tx);
        await tx.commit();
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // Ignore rollback failure when transaction is already aborted
        }
        throw err;
      }
      promoSkuTagsTableEnsured = true;
      return;
    }

    if (!hasTagId) {
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        // Migrate legacy single-row schema inside one atomic transaction (never drops without rollback safety)
        const legacyRowsRes = await new sql.Request(tx).query(`
          SELECT
            LTRIM(RTRIM(ItemNumber)) AS itemNumber,
            IsGeneric AS isGeneric,
            ISNULL(CampaignAliases, N'') AS campaignAliases,
            ISNULL(Notes, N'') AS notes,
            UpdatedBy AS updatedBy
          FROM dbo.tbl_promo_sku_tags
        `);

        const migratedEntries: Array<{
          itemNumber: string;
          campaignName: string;
          notes: string;
          updatedBy: string;
        }> = [];

        for (const r of legacyRowsRes.recordset) {
          if (!r.isGeneric) continue;
          const itemNumber = String(r.itemNumber ?? '').trim();
          if (!itemNumber) continue;
          const rawAliases = String(r.campaignAliases ?? '').trim();
          const notes = String(r.notes ?? '').trim();
          const updatedBy = String(r.updatedBy ?? 'system').trim() || 'system';
          const names = rawAliases
            ? rawAliases
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : ['Shared Promo Campaign'];

          for (const name of names) {
            migratedEntries.push({
              itemNumber,
              campaignName: name.slice(0, 150),
              notes: notes.slice(0, 500),
              updatedBy: updatedBy.slice(0, 100),
            });
          }
        }

        await createPromoSkuTagsTableV2(tx, 'tbl_promo_sku_tags_v2', 'PK_tbl_promo_sku_tags_v2', false);

        if (migratedEntries.length > 0) {
          for (const entry of migratedEntries) {
            await new sql.Request(tx)
              .input('itemNumber', sql.VarChar(50), entry.itemNumber)
              .input('campaignName', sql.NVarChar(150), entry.campaignName)
              .input('notes', sql.NVarChar(500), entry.notes)
              .input('updatedBy', sql.VarChar(100), entry.updatedBy)
              .query(`
                INSERT INTO dbo.tbl_promo_sku_tags_v2
                  (ItemNumber, CampaignName, DateFrom, DateTo, StoreScope, Notes, IsActive, UpdatedBy, UpdatedAt)
                VALUES
                  (@itemNumber, @campaignName, NULL, NULL, N'ALL', @notes, 1, @updatedBy, GETDATE());
              `);
          }
        } else {
          await seedDefaultPromoSkuTags(tx, 'tbl_promo_sku_tags_v2');
        }

        await new sql.Request(tx).query(`
          DROP TABLE dbo.tbl_promo_sku_tags;
          EXEC sp_rename 'dbo.tbl_promo_sku_tags_v2', 'tbl_promo_sku_tags';
          EXEC sp_rename 'dbo.PK_tbl_promo_sku_tags_v2', 'PK_tbl_promo_sku_tags', 'OBJECT';
          CREATE NONCLUSTERED INDEX IX_tbl_promo_sku_tags_item_dates
            ON dbo.tbl_promo_sku_tags (ItemNumber, IsActive, DateFrom, DateTo);
        `);

        await tx.commit();
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // Ignore rollback failure when transaction is already aborted
        }
        throw err;
      }
    }

    promoSkuTagsTableEnsured = true;
  })().catch((err) => {
    ensurePromoSkuTagsPromise = null;
    throw err;
  });

  return ensurePromoSkuTagsPromise;
}

/**
 * Loads all active campaign run tags grouped by trimmed ItemNumber (newest DateFrom first).
 * Gracefully handles an uninitialized or legacy table without failing catalog loads.
 */
export async function fetchPromoSkuTagsByItem(
  pool: sql.ConnectionPool,
): Promise<Map<string, PromoSkuCampaignTag[]>> {
  const map = new Map<string, PromoSkuCampaignTag[]>();
  try {
    const probe = await pool.request().query(`
      SELECT
        CASE WHEN OBJECT_ID('dbo.tbl_promo_sku_tags', 'U') IS NOT NULL
              AND COL_LENGTH('dbo.tbl_promo_sku_tags', 'TagID') IS NOT NULL
             THEN 1 ELSE 0 END AS isReady
    `);

    if (!probe.recordset[0]?.isReady) {
      return map;
    }

    const res = await pool.request().query(`
      SELECT
        TagID AS tagId,
        LTRIM(RTRIM(ItemNumber)) AS itemNumber,
        LTRIM(RTRIM(CampaignName)) AS campaignName,
        DateFrom AS dateFrom,
        DateTo AS dateTo,
        ISNULL(StoreScope, N'ALL') AS storeScope,
        ISNULL(Notes, N'') AS notes,
        UpdatedBy AS updatedBy,
        UpdatedAt AS updatedAt
      FROM dbo.tbl_promo_sku_tags
      WHERE IsActive = 1
      ORDER BY
        CASE WHEN DateFrom IS NULL THEN 1 ELSE 0 END ASC,
        DateFrom DESC,
        CampaignName ASC,
        TagID DESC;
    `);

    for (const row of res.recordset) {
      const code = String(row.itemNumber ?? '').trim();
      const campaignName = String(row.campaignName ?? '').trim();
      if (!code || !campaignName) continue;
      const parsedScope = parseStoreScope(row.storeScope);
      const entry: PromoSkuCampaignTag = {
        tagId: Number(row.tagId),
        itemNumber: code,
        campaignName,
        dateFrom: formatDateOnly(row.dateFrom),
        dateTo: formatDateOnly(row.dateTo),
        storeScope: parsedScope.storeScope,
        storeNames: parsedScope.storeNames,
        notes: String(row.notes ?? '').trim(),
        updatedBy: row.updatedBy ? String(row.updatedBy).trim() : null,
        updatedAt:
          row.updatedAt instanceof Date
            ? row.updatedAt.toISOString()
            : row.updatedAt
            ? String(row.updatedAt)
            : null,
      };
      const existing = map.get(code) ?? [];
      existing.push(entry);
      map.set(code, existing);
    }
  } catch (err) {
    console.warn('Warning: failed to read dbo.tbl_promo_sku_tags:', err);
  }
  return map;
}
