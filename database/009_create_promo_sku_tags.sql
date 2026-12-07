/*
  009_create_promo_sku_tags.sql
  Campaign-run mapping table for Shared / Generic POS Promotion SKUs.

  Allows Administrators to map one generic POS ItemNumber (e.g. 9711078 - Promo SetA)
  to MULTIPLE specific Marketing campaigns — including different promos that share the
  same SKU within the same month — by recording CampaignName, DateFrom, DateTo, and
  participating StoreScope ('ALL' or comma-separated LOCATIONNAME list).

  Safe to run multiple times (idempotent) on any SQL Server 2012+ compatibility level.
  Upgrades the earlier single-row schema in-place if dbo.tbl_promo_sku_tags already
  exists without TagID.
*/

IF OBJECT_ID('dbo.tbl_promo_sku_tags', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbl_promo_sku_tags (
    TagID        INT IDENTITY(1,1) NOT NULL,
    ItemNumber   VARCHAR(50)       NOT NULL,
    CampaignName NVARCHAR(150)     NOT NULL,
    DateFrom     DATE              NULL,
    DateTo       DATE              NULL,
    StoreScope   NVARCHAR(1000)    NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_StoreScope DEFAULT (N'ALL'),
    Notes        NVARCHAR(500)     NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_Notes DEFAULT (N''),
    IsActive     BIT               NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_IsActive DEFAULT (1),
    UpdatedBy    VARCHAR(100)      NULL,
    UpdatedAt    DATETIME          NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_UpdatedAt DEFAULT (GETDATE()),
    CONSTRAINT PK_tbl_promo_sku_tags PRIMARY KEY CLUSTERED (TagID)
  );

  CREATE NONCLUSTERED INDEX IX_tbl_promo_sku_tags_item_dates
    ON dbo.tbl_promo_sku_tags (ItemNumber, IsActive, DateFrom, DateTo);
END
GO

IF OBJECT_ID('dbo.tbl_promo_sku_tags', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.tbl_promo_sku_tags', 'TagID') IS NULL
BEGIN
  -- Dynamic SQL prevents compile-time column resolution errors when TagID already exists
  -- and uses XML splitting so it works on all SQL Server compatibility levels.
  EXEC(N'
    CREATE TABLE dbo.tbl_promo_sku_tags_v2 (
      TagID        INT IDENTITY(1,1) NOT NULL,
      ItemNumber   VARCHAR(50)       NOT NULL,
      CampaignName NVARCHAR(150)     NOT NULL,
      DateFrom     DATE              NULL,
      DateTo       DATE              NULL,
      StoreScope   NVARCHAR(1000)    NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_StoreScope DEFAULT (N''ALL''),
      Notes        NVARCHAR(500)     NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_Notes DEFAULT (N''''),
      IsActive     BIT               NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_IsActive DEFAULT (1),
      UpdatedBy    VARCHAR(100)      NULL,
      UpdatedAt    DATETIME          NOT NULL CONSTRAINT DF_tbl_promo_sku_tags_UpdatedAt DEFAULT (GETDATE()),
      CONSTRAINT PK_tbl_promo_sku_tags_v2 PRIMARY KEY CLUSTERED (TagID)
    );

    ;WITH SplitSrc AS (
      SELECT
        LTRIM(RTRIM(t.ItemNumber)) AS ItemNumber,
        CAST(
          N''<x>'' + REPLACE(
            REPLACE(
              REPLACE(ISNULL(NULLIF(t.CampaignAliases, N''''), N''Shared Promo Campaign''), N''&'', N''&amp;''),
              N''<'', N''&lt;''
            ),
            N'','', N''</x><x>''
          ) + N''</x>'' AS XML
        ) AS XmlAliases,
        ISNULL(t.Notes, N'''') AS Notes,
        t.UpdatedBy,
        ISNULL(t.UpdatedAt, GETDATE()) AS UpdatedAt
      FROM dbo.tbl_promo_sku_tags t
      WHERE t.IsGeneric = 1
    )
    INSERT INTO dbo.tbl_promo_sku_tags_v2
      (ItemNumber, CampaignName, DateFrom, DateTo, StoreScope, Notes, IsActive, UpdatedBy, UpdatedAt)
    SELECT
      s.ItemNumber,
      LEFT(LTRIM(RTRIM(n.value(''.'', ''NVARCHAR(150)''))), 150),
      NULL,
      NULL,
      N''ALL'',
      s.Notes,
      1,
      s.UpdatedBy,
      s.UpdatedAt
    FROM SplitSrc s
    CROSS APPLY s.XmlAliases.nodes(''/x'') AS x(n)
    WHERE LTRIM(RTRIM(n.value(''.'', ''NVARCHAR(150)''))) <> N'''';

    DROP TABLE dbo.tbl_promo_sku_tags;
    EXEC sp_rename ''dbo.tbl_promo_sku_tags_v2'', ''tbl_promo_sku_tags'';
    EXEC sp_rename ''dbo.PK_tbl_promo_sku_tags_v2'', ''PK_tbl_promo_sku_tags'', ''OBJECT'';

    CREATE NONCLUSTERED INDEX IX_tbl_promo_sku_tags_item_dates
      ON dbo.tbl_promo_sku_tags (ItemNumber, IsActive, DateFrom, DateTo);
  ');
END
GO

-- Seed initial examples only when the table is empty
IF OBJECT_ID('dbo.tbl_promo_sku_tags', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.tbl_promo_sku_tags)
BEGIN
  INSERT INTO dbo.tbl_promo_sku_tags (ItemNumber, CampaignName, DateFrom, DateTo, StoreScope, Notes, UpdatedBy)
  VALUES
    ('9711078', N'Higalaay Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetA SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
    ('9711078', N'Dinagyang Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetA SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
    ('9711079', N'Higalaay Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetB SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
    ('9711079', N'Dinagyang Festival Promo', NULL, NULL, N'ALL', N'Generic Promo SetB SKU — set exact campaign dates & participating stores in Administration -> Promo SKU Tags.', 'system'),
    ('9811107', N'Festival / Regional Tie-up Promo', NULL, NULL, N'ALL', N'Generic J.Coffee Promo SKU — add specific campaign runs with dates & stores as promos launch.', 'system');
END
GO
