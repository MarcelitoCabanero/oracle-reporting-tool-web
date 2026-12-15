/* ============================================================================
   010_create_manpower_budget_schema.sql
   Shared OracleDB Schema & Stored Procedures for Manpower Budget
   Used by both:
     - oracle-reporting-tool-desktop (store-level daily MR encoding)
     - oracle-reporting-tool-web     (Rate Cards, Plantilla, Overview, Overrides)

   Idempotent: safe to re-run without dropping existing data.
   Query safety: reads actual POS Net Sales strictly from dbo.agg_daily_revenuecenter
                 (never scans dbo.dts_details).
   ============================================================================ */

SET ANSI_NULLS ON;
GO
SET QUOTED_IDENTIFIER ON;
GO

/* ----------------------------------------------------------------------------
   1. TABLES
   ---------------------------------------------------------------------------- */

IF OBJECT_ID(N'dbo.manpower_positions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_positions (
    position_code         VARCHAR(24)  NOT NULL,
    position_name         VARCHAR(60)  NOT NULL,
    short_label           VARCHAR(24)  NOT NULL,
    pay_basis             VARCHAR(10)  NOT NULL, -- 'MONTHLY' | 'DAILY'
    default_apply_agency_sc BIT        NOT NULL CONSTRAINT DF_mp_pos_agency DEFAULT (1),
    sort_order            INT          NOT NULL,
    is_active             BIT          NOT NULL CONSTRAINT DF_mp_pos_active DEFAULT (1),
    CONSTRAINT PK_manpower_positions PRIMARY KEY CLUSTERED (position_code),
    CONSTRAINT CK_manpower_positions_basis CHECK (pay_basis IN ('MONTHLY', 'DAILY'))
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_wage_tiers', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_wage_tiers (
    tier_id      INT IDENTITY(1,1) NOT NULL,
    tier_code    VARCHAR(30)       NOT NULL,
    tier_name    VARCHAR(80)       NOT NULL,
    description  VARCHAR(200)      NULL,
    is_active    BIT               NOT NULL CONSTRAINT DF_mp_tier_active DEFAULT (1),
    created_at   DATETIME2         NOT NULL CONSTRAINT DF_mp_tier_created DEFAULT (SYSDATETIME()),
    updated_by   VARCHAR(50)       NULL,
    updated_at   DATETIME2         NOT NULL CONSTRAINT DF_mp_tier_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_wage_tiers PRIMARY KEY CLUSTERED (tier_id),
    CONSTRAINT UQ_manpower_wage_tiers_code UNIQUE (tier_code)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_rate_versions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_rate_versions (
    version_id             INT IDENTITY(1,1) NOT NULL,
    tier_id                INT               NOT NULL,
    effective_from         DATE              NOT NULL,
    working_days_per_month TINYINT           NOT NULL CONSTRAINT DF_mp_rv_days DEFAULT (26),
    paid_hours_per_day     DECIMAL(4,2)      NOT NULL CONSTRAINT DF_mp_rv_paidhrs DEFAULT (8.00),
    shift_hours            DECIMAL(4,2)      NOT NULL CONSTRAINT DF_mp_rv_shifthrs DEFAULT (9.00),
    benefits_pct           DECIMAL(6,4)      NOT NULL CONSTRAINT DF_mp_rv_benpct DEFAULT (0.1400),
    agency_sc_pct          DECIMAL(6,4)      NOT NULL CONSTRAINT DF_mp_rv_scpct DEFAULT (0.1000),
    default_transpo_daily  DECIMAL(10,2)     NOT NULL CONSTRAINT DF_mp_rv_transpo DEFAULT (0.00),
    notes                  VARCHAR(250)      NULL,
    updated_by             VARCHAR(50)       NULL,
    updated_at             DATETIME2         NOT NULL CONSTRAINT DF_mp_rv_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_rate_versions PRIMARY KEY CLUSTERED (version_id),
    CONSTRAINT FK_mp_rv_tier FOREIGN KEY (tier_id) REFERENCES dbo.manpower_wage_tiers (tier_id),
    CONSTRAINT UQ_mp_rv_tier_date UNIQUE (tier_id, effective_from),
    CONSTRAINT CK_mp_rv_days CHECK (working_days_per_month BETWEEN 1 AND 31),
    CONSTRAINT CK_mp_rv_paidhrs CHECK (paid_hours_per_day > 0),
    CONSTRAINT CK_mp_rv_shifthrs CHECK (shift_hours > 0)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_rate_lines', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_rate_lines (
    version_id        INT           NOT NULL,
    position_code     VARCHAR(24)   NOT NULL,
    basic_rate        DECIMAL(12,2) NOT NULL CONSTRAINT DF_mp_rl_basic DEFAULT (0.00),
    position_premium  DECIMAL(10,2) NOT NULL CONSTRAINT DF_mp_rl_prem DEFAULT (0.00),
    monthly_allowance DECIMAL(10,2) NOT NULL CONSTRAINT DF_mp_rl_allow DEFAULT (0.00),
    apply_agency_sc   BIT           NOT NULL CONSTRAINT DF_mp_rl_sc DEFAULT (1),
    CONSTRAINT PK_manpower_rate_lines PRIMARY KEY CLUSTERED (version_id, position_code),
    CONSTRAINT FK_mp_rl_version FOREIGN KEY (version_id) REFERENCES dbo.manpower_rate_versions (version_id) ON DELETE CASCADE,
    CONSTRAINT FK_mp_rl_pos FOREIGN KEY (position_code) REFERENCES dbo.manpower_positions (position_code)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_store_config', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_store_config (
    location_name           VARCHAR(50)   NOT NULL,
    tier_id                 INT           NOT NULL,
    transpo_allowance_daily DECIMAL(10,2) NULL, -- NULL inherits rate version default
    target_cs_pct           DECIMAL(5,4)  NOT NULL CONSTRAINT DF_mp_sc_target DEFAULT (0.1500),
    updated_by              VARCHAR(50)   NULL,
    updated_at              DATETIME2     NOT NULL CONSTRAINT DF_mp_sc_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_store_config PRIMARY KEY CLUSTERED (location_name),
    CONSTRAINT FK_mp_sc_tier FOREIGN KEY (tier_id) REFERENCES dbo.manpower_wage_tiers (tier_id),
    CONSTRAINT CK_mp_sc_target CHECK (target_cs_pct > 0 AND target_cs_pct <= 1)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_store_rate_overrides', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_store_rate_overrides (
    location_name       VARCHAR(50)   NOT NULL,
    position_code       VARCHAR(24)   NOT NULL,
    basic_rate_override DECIMAL(12,2) NULL,
    premium_override    DECIMAL(10,2) NULL,
    allowance_override  DECIMAL(10,2) NULL,
    updated_by          VARCHAR(50)   NULL,
    updated_at          DATETIME2     NOT NULL CONSTRAINT DF_mp_sro_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_store_rate_overrides PRIMARY KEY CLUSTERED (location_name, position_code),
    CONSTRAINT FK_mp_sro_pos FOREIGN KEY (position_code) REFERENCES dbo.manpower_positions (position_code)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_plantilla', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_plantilla (
    location_name   VARCHAR(50)  NOT NULL,
    position_code   VARCHAR(24)  NOT NULL,
    plantilla_count INT          NOT NULL CONSTRAINT DF_mp_pl_target DEFAULT (0),
    existing_count  INT          NOT NULL CONSTRAINT DF_mp_pl_exist DEFAULT (0),
    remarks         VARCHAR(150) NULL,
    updated_by      VARCHAR(50)  NULL,
    updated_at      DATETIME2    NOT NULL CONSTRAINT DF_mp_pl_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_plantilla PRIMARY KEY CLUSTERED (location_name, position_code),
    CONSTRAINT FK_mp_pl_pos FOREIGN KEY (position_code) REFERENCES dbo.manpower_positions (position_code),
    CONSTRAINT CK_mp_pl_counts CHECK (plantilla_count >= 0 AND existing_count >= 0)
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_daily_budget', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_daily_budget (
    location_name VARCHAR(50) NOT NULL,
    budget_date   DATE        NOT NULL,
    position_code VARCHAR(24) NOT NULL,
    headcount_mr  INT         NOT NULL CONSTRAINT DF_mp_db_mr DEFAULT (0),
    source_app    VARCHAR(20) NOT NULL CONSTRAINT DF_mp_db_src DEFAULT ('web'),
    updated_by    VARCHAR(50) NULL,
    updated_at    DATETIME2   NOT NULL CONSTRAINT DF_mp_db_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_daily_budget PRIMARY KEY CLUSTERED (location_name, budget_date, position_code),
    CONSTRAINT FK_mp_db_pos FOREIGN KEY (position_code) REFERENCES dbo.manpower_positions (position_code),
    CONSTRAINT CK_mp_db_mr CHECK (headcount_mr >= 0),
    CONSTRAINT CK_mp_db_src CHECK (source_app IN ('desktop', 'web'))
  );
  CREATE NONCLUSTERED INDEX IX_manpower_daily_budget_date
    ON dbo.manpower_daily_budget (budget_date, location_name) INCLUDE (position_code, headcount_mr, source_app);
END
GO

IF OBJECT_ID(N'dbo.manpower_daily_remarks', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_daily_remarks (
    location_name VARCHAR(50)  NOT NULL,
    budget_date   DATE         NOT NULL,
    remarks       VARCHAR(250) NULL,
    source_app    VARCHAR(20)  NOT NULL CONSTRAINT DF_mp_dr_src DEFAULT ('web'),
    updated_by    VARCHAR(50)  NULL,
    updated_at    DATETIME2    NOT NULL CONSTRAINT DF_mp_dr_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_daily_remarks PRIMARY KEY CLUSTERED (location_name, budget_date),
    CONSTRAINT CK_mp_dr_src CHECK (source_app IN ('desktop', 'web'))
  );
END
GO

IF OBJECT_ID(N'dbo.manpower_month_locks', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.manpower_month_locks (
    location_name VARCHAR(50)  NOT NULL,
    budget_year   SMALLINT     NOT NULL,
    budget_month  TINYINT      NOT NULL,
    is_locked     BIT          NOT NULL,
    reason        VARCHAR(200) NULL,
    updated_by    VARCHAR(50)  NULL,
    updated_at    DATETIME2    NOT NULL CONSTRAINT DF_mp_ml_updated DEFAULT (SYSDATETIME()),
    CONSTRAINT PK_manpower_month_locks PRIMARY KEY CLUSTERED (location_name, budget_year, budget_month),
    CONSTRAINT CK_mp_ml_month CHECK (budget_month BETWEEN 1 AND 12)
  );
END
GO

/* ----------------------------------------------------------------------------
   2. SEED CANONICAL POSITIONS & BASELINE WAGE TIERS (IDEMPOTENT)
   ---------------------------------------------------------------------------- */

MERGE dbo.manpower_positions AS tgt
USING (VALUES
  ('SM',          'Store Manager',         'SM',         'MONTHLY', 0,  1),
  ('ASM',         'Asst. Store Manager',   'ASM',        'MONTHLY', 0,  2),
  ('SHM',         'Shift Manager',         'SHM',        'MONTHLY', 0,  3),
  ('MT',          'Management Trainee',    'MT',         'MONTHLY', 1,  4),
  ('TL_BAKER',    'Team Leader Baker',     'TL Baker',   'DAILY',   1,  5),
  ('TL_FL',       'Team Leader FL',        'TL FL',      'DAILY',   1,  6),
  ('BAKER',       'Baker',                 'Baker',      'DAILY',   1,  7),
  ('FRONTLINER',  'Frontliner',            'FL',         'DAILY',   1,  8),
  ('BARISTA',     'Barista',               'Barista',    'DAILY',   1,  9),
  ('IC',          'Inventory Controller',  'IC',         'DAILY',   1, 10),
  ('UTILITY',     'Utility',               'Utility',    'DAILY',   1, 11),
  ('MAINTENANCE', 'Maintenance',           'Maint',      'DAILY',   1, 12)
) AS src (position_code, position_name, short_label, pay_basis, default_apply_agency_sc, sort_order)
ON tgt.position_code = src.position_code
WHEN NOT MATCHED THEN
  INSERT (position_code, position_name, short_label, pay_basis, default_apply_agency_sc, sort_order)
  VALUES (src.position_code, src.position_name, src.short_label, src.pay_basis, src.default_apply_agency_sc, src.sort_order);
GO

MERGE dbo.manpower_wage_tiers AS tgt
USING (VALUES
  ('NCR',        'NCR (Metro Manila)',        'Standard NCR wage base (Basic 755/day)',               1),
  ('REGIONAL',   'Regional (LMC / AVM / DCT)','Regional provincial wage base (Basic 610/day)',        1),
  ('OFF_ISLAND', 'Off-Island (Provincial)',   'Off-Island management & provincial wage base',         1)
) AS src (tier_code, tier_name, description, is_active)
ON tgt.tier_code = src.tier_code
WHEN NOT MATCHED THEN
  INSERT (tier_code, tier_name, description, is_active, updated_by)
  VALUES (src.tier_code, src.tier_name, src.description, src.is_active, 'seed');
GO

-- Seed baseline 2025-01-01 rate versions for each tier if no version exists yet
DECLARE @NcrTierId INT = (SELECT tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'NCR');
DECLARE @RegTierId INT = (SELECT tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'REGIONAL');
DECLARE @OffTierId INT = (SELECT tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'OFF_ISLAND');

IF @NcrTierId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.manpower_rate_versions WHERE tier_id = @NcrTierId)
BEGIN
  INSERT INTO dbo.manpower_rate_versions (tier_id, effective_from, working_days_per_month, paid_hours_per_day, shift_hours, benefits_pct, agency_sc_pct, default_transpo_daily, notes, updated_by)
  VALUES (@NcrTierId, '2025-01-01', 26, 8.00, 9.00, 0.1400, 0.1000, 0.00, 'Initial NCR baseline from Rate pr hr template', 'seed');
  DECLARE @V1 INT = SCOPE_IDENTITY();
  INSERT INTO dbo.manpower_rate_lines (version_id, position_code, basic_rate, position_premium, monthly_allowance, apply_agency_sc)
  VALUES
    (@V1, 'SM',          34300.00,  0.00, 2500.00, 0),
    (@V1, 'ASM',         27000.00,  0.00, 2000.00, 0),
    (@V1, 'SHM',         23000.00,  0.00, 1000.00, 0),
    (@V1, 'MT',          22000.00,  0.00,    0.00, 1),
    (@V1, 'TL_BAKER',      755.00, 84.00,    0.00, 1),
    (@V1, 'TL_FL',         755.00, 84.00,    0.00, 1),
    (@V1, 'BAKER',         755.00, 34.00,    0.00, 1),
    (@V1, 'FRONTLINER',    755.00,  0.00,    0.00, 1),
    (@V1, 'BARISTA',       755.00, 34.00,    0.00, 1),
    (@V1, 'IC',            755.00, 34.00,    0.00, 1),
    (@V1, 'UTILITY',       755.00,  0.00,    0.00, 1),
    (@V1, 'MAINTENANCE',   755.00,  0.00,    0.00, 1);
END

IF @RegTierId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.manpower_rate_versions WHERE tier_id = @RegTierId)
BEGIN
  INSERT INTO dbo.manpower_rate_versions (tier_id, effective_from, working_days_per_month, paid_hours_per_day, shift_hours, benefits_pct, agency_sc_pct, default_transpo_daily, notes, updated_by)
  VALUES (@RegTierId, '2025-01-01', 26, 8.00, 9.00, 0.1400, 0.1000, 0.00, 'Initial Regional (LMC/AVM/DCT) baseline from Rate pr hr template', 'seed');
  DECLARE @V2 INT = SCOPE_IDENTITY();
  INSERT INTO dbo.manpower_rate_lines (version_id, position_code, basic_rate, position_premium, monthly_allowance, apply_agency_sc)
  VALUES
    (@V2, 'SM',          34300.00,   0.00, 2500.00, 0),
    (@V2, 'ASM',         27000.00,   0.00, 2000.00, 0),
    (@V2, 'SHM',         23000.00,   0.00, 1000.00, 0),
    (@V2, 'MT',          22000.00,   0.00,    0.00, 1),
    (@V2, 'TL_BAKER',      610.00, 137.50,    0.00, 1),
    (@V2, 'TL_FL',         610.00, 137.50,    0.00, 1),
    (@V2, 'BAKER',         610.00,  75.00,    0.00, 1),
    (@V2, 'FRONTLINER',    610.00,  30.00,    0.00, 1),
    (@V2, 'BARISTA',       610.00,  75.00,    0.00, 1),
    (@V2, 'IC',            610.00,  75.00,    0.00, 1),
    (@V2, 'UTILITY',       610.00,  30.00,    0.00, 1),
    (@V2, 'MAINTENANCE',   610.00,  30.00,    0.00, 1);
END

IF @OffTierId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.manpower_rate_versions WHERE tier_id = @OffTierId)
BEGIN
  INSERT INTO dbo.manpower_rate_versions (tier_id, effective_from, working_days_per_month, paid_hours_per_day, shift_hours, benefits_pct, agency_sc_pct, default_transpo_daily, notes, updated_by)
  VALUES (@OffTierId, '2025-01-01', 26, 8.00, 9.00, 0.1400, 0.1000, 0.00, 'Initial Off-Island baseline from Rate pr hr template', 'seed');
  DECLARE @V3 INT = SCOPE_IDENTITY();
  INSERT INTO dbo.manpower_rate_lines (version_id, position_code, basic_rate, position_premium, monthly_allowance, apply_agency_sc)
  VALUES
    (@V3, 'SM',          34300.00,   0.00, 2500.00, 0),
    (@V3, 'ASM',         27000.00,   0.00, 2000.00, 0),
    (@V3, 'SHM',         19000.00,   0.00, 1000.00, 0),
    (@V3, 'MT',          18000.00,   0.00,    0.00, 1),
    (@V3, 'TL_BAKER',      610.00, 137.50,    0.00, 1),
    (@V3, 'TL_FL',         610.00, 137.50,    0.00, 1),
    (@V3, 'BAKER',         610.00,  75.00,    0.00, 1),
    (@V3, 'FRONTLINER',    610.00,  30.00,    0.00, 1),
    (@V3, 'BARISTA',       610.00,  75.00,    0.00, 1),
    (@V3, 'IC',            610.00,  75.00,    0.00, 1),
    (@V3, 'UTILITY',       610.00,  30.00,    0.00, 1),
    (@V3, 'MAINTENANCE',   610.00,  30.00,    0.00, 1);
END
GO

/* ----------------------------------------------------------------------------
   3. SHARED STORED PROCEDURES (DESKTOP + WEB CONTRACT)
   ---------------------------------------------------------------------------- */

CREATE PROCEDURE dbo.usp_GetManpowerEffectiveRates
  @LocationName VARCHAR(50),
  @AsOfDate     DATE = NULL
AS
BEGIN
  SET NOCOUNT ON;

  DECLARE @EffectiveDate DATE = ISNULL(@AsOfDate, CAST(GETDATE() AS DATE));
  DECLARE @DefaultTierId INT = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'NCR' ORDER BY tier_id ASC);
  IF @DefaultTierId IS NULL
    SET @DefaultTierId = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE is_active = 1 ORDER BY tier_id ASC);

  DECLARE @TierId INT;
  DECLARE @StoreTranspo DECIMAL(10,2);
  DECLARE @TargetCsPct DECIMAL(5,4) = 0.1500;

  SELECT
    @TierId       = sc.tier_id,
    @StoreTranspo = sc.transpo_allowance_daily,
    @TargetCsPct  = sc.target_cs_pct
  FROM dbo.manpower_store_config sc
  WHERE sc.location_name = @LocationName;

  IF @TierId IS NULL
    SET @TierId = @DefaultTierId;

  -- Latest rate version on or before @EffectiveDate, fallback to earliest version for the tier
  DECLARE @VersionId INT = (
    SELECT TOP 1 version_id
    FROM dbo.manpower_rate_versions
    WHERE tier_id = @TierId AND effective_from <= @EffectiveDate
    ORDER BY effective_from DESC
  );
  IF @VersionId IS NULL
    SET @VersionId = (
      SELECT TOP 1 version_id
      FROM dbo.manpower_rate_versions
      WHERE tier_id = @TierId
      ORDER BY effective_from ASC
    );

  ;WITH Resolved AS (
    SELECT
      p.position_code,
      p.position_name,
      p.short_label,
      p.pay_basis,
      p.sort_order,
      t.tier_id,
      t.tier_code,
      t.tier_name,
      rv.version_id,
      rv.effective_from,
      rv.working_days_per_month,
      rv.paid_hours_per_day,
      rv.shift_hours,
      rv.benefits_pct,
      rv.agency_sc_pct,
      @TargetCsPct AS target_cs_pct,
      ISNULL(@StoreTranspo, rv.default_transpo_daily) AS effective_transpo_daily,
      ISNULL(sro.basic_rate_override, ISNULL(rl.basic_rate, 0)) AS basic_rate,
      ISNULL(sro.premium_override, ISNULL(rl.position_premium, 0)) AS position_premium,
      ISNULL(sro.allowance_override, ISNULL(rl.monthly_allowance, 0)) AS monthly_allowance,
      ISNULL(rl.apply_agency_sc, p.default_apply_agency_sc) AS apply_agency_sc,
      CASE
        WHEN sro.basic_rate_override IS NOT NULL
          OR sro.premium_override IS NOT NULL
          OR sro.allowance_override IS NOT NULL
        THEN CAST(1 AS BIT)
        ELSE CAST(0 AS BIT)
      END AS has_position_override
    FROM dbo.manpower_positions p
    INNER JOIN dbo.manpower_wage_tiers t ON t.tier_id = @TierId
    INNER JOIN dbo.manpower_rate_versions rv ON rv.version_id = @VersionId
    LEFT JOIN dbo.manpower_rate_lines rl
      ON rl.version_id = rv.version_id AND rl.position_code = p.position_code
    LEFT JOIN dbo.manpower_store_rate_overrides sro
      ON sro.location_name = @LocationName AND sro.position_code = p.position_code
    WHERE p.is_active = 1
  ),
  Computed AS (
    SELECT
      r.*,
      CASE
        WHEN r.pay_basis = 'MONTHLY' THEN
          ROUND(
            r.basic_rate
            + (r.basic_rate * r.benefits_pct)
            + (CASE WHEN r.apply_agency_sc = 1 THEN r.basic_rate * r.agency_sc_pct ELSE 0 END)
            + r.monthly_allowance,
            2
          )
        ELSE
          ROUND(
            ROUND(
              r.basic_rate
              + r.position_premium
              + r.effective_transpo_daily
              + (r.basic_rate * r.benefits_pct)
              + (CASE WHEN r.apply_agency_sc = 1 THEN r.basic_rate * r.agency_sc_pct ELSE 0 END),
              2
            ) * r.working_days_per_month,
            2
          )
      END AS monthly_cost,
      CASE
        WHEN r.pay_basis = 'MONTHLY' THEN
          ROUND(
            ROUND(
              r.basic_rate
              + (r.basic_rate * r.benefits_pct)
              + (CASE WHEN r.apply_agency_sc = 1 THEN r.basic_rate * r.agency_sc_pct ELSE 0 END)
              + r.monthly_allowance,
              2
            ) / NULLIF(CAST(r.working_days_per_month AS DECIMAL(10,4)), 0),
            2
          )
        ELSE
          ROUND(
            r.basic_rate
            + r.position_premium
            + r.effective_transpo_daily
            + (r.basic_rate * r.benefits_pct)
            + (CASE WHEN r.apply_agency_sc = 1 THEN r.basic_rate * r.agency_sc_pct ELSE 0 END),
            2
          )
      END AS daily_rate
    FROM Resolved r
  )
  SELECT
    c.position_code,
    c.position_name,
    c.short_label,
    c.pay_basis,
    c.sort_order,
    c.tier_id,
    c.tier_code,
    c.tier_name,
    c.version_id,
    c.effective_from,
    c.working_days_per_month,
    c.paid_hours_per_day,
    c.shift_hours,
    c.benefits_pct,
    c.agency_sc_pct,
    c.target_cs_pct,
    c.effective_transpo_daily,
    c.basic_rate,
    c.position_premium,
    c.monthly_allowance,
    c.apply_agency_sc,
    c.has_position_override,
    c.daily_rate,
    ROUND(c.daily_rate / NULLIF(c.paid_hours_per_day, 0), 2) AS hourly_rate,
    c.monthly_cost
  FROM Computed c
  ORDER BY c.sort_order ASC;
END
GO

CREATE PROCEDURE dbo.usp_GetManpowerDailyBudget
  @LocationName VARCHAR(50),
  @Year         INT,
  @Month        INT
AS
BEGIN
  SET NOCOUNT ON;

  IF @Month < 1 OR @Month > 12
    THROW 50001, 'Month must be between 1 and 12.', 1;

  DECLARE @StartDate DATE = DATEFROMPARTS(@Year, @Month, 1);
  DECLARE @EndDate   DATE = EOMONTH(@StartDate);
  DECLARE @FirstOfCurrentMonth DATE = DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1);

  -- Determine Desktop lock state (automatic past-month lock, overrideable by manpower_month_locks)
  DECLARE @IsLockedForDesktop BIT = CASE WHEN @StartDate < @FirstOfCurrentMonth THEN 1 ELSE 0 END;
  DECLARE @LockOverride BIT = NULL;
  DECLARE @LockReason VARCHAR(200) = NULL;
  SELECT
    @LockOverride = ml.is_locked,
    @LockReason   = ml.reason
  FROM dbo.manpower_month_locks ml
  WHERE ml.location_name = @LocationName
    AND ml.budget_year = @Year
    AND ml.budget_month = @Month;

  IF @LockOverride IS NOT NULL
    SET @IsLockedForDesktop = @LockOverride;

  DECLARE @DefaultTierId INT = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'NCR' ORDER BY tier_id ASC);
  IF @DefaultTierId IS NULL
    SET @DefaultTierId = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE is_active = 1 ORDER BY tier_id ASC);

  DECLARE @TierId INT;
  DECLARE @StoreTranspo DECIMAL(10,2);
  DECLARE @TargetCsPct DECIMAL(5,4) = 0.1500;
  SELECT
    @TierId       = sc.tier_id,
    @StoreTranspo = sc.transpo_allowance_daily,
    @TargetCsPct  = sc.target_cs_pct
  FROM dbo.manpower_store_config sc
  WHERE sc.location_name = @LocationName;
  IF @TierId IS NULL SET @TierId = @DefaultTierId;

  DECLARE @TierCode VARCHAR(30), @TierName VARCHAR(80);
  SELECT @TierCode = tier_code, @TierName = tier_name
  FROM dbo.manpower_wage_tiers
  WHERE tier_id = @TierId;

  -- Build day-by-day calendar + resolve effective rate version per date (handles mid-month wage hikes)
  CREATE TABLE #DailyGrid (
    day_num             INT           NOT NULL,
    budget_date         DATE          NOT NULL,
    position_code       VARCHAR(24)   NOT NULL,
    sort_order          INT           NOT NULL,
    headcount_mr        INT           NOT NULL,
    shift_hours         DECIMAL(4,2)  NOT NULL,
    man_hours           DECIMAL(10,2) NOT NULL,
    daily_rate          DECIMAL(12,2) NOT NULL,
    cs_php              DECIMAL(14,2) NOT NULL,
    plantilla_count     INT           NOT NULL,
    existing_count      INT           NOT NULL,
    exceeds_plantilla   BIT           NOT NULL,
    source_app          VARCHAR(20)   NULL,
    updated_by          VARCHAR(50)   NULL,
    updated_at          DATETIME2     NULL
  );

  ;WITH Days AS (
    SELECT 1 AS day_num, @StartDate AS budget_date
    UNION ALL
    SELECT day_num + 1, DATEADD(DAY, 1, budget_date)
    FROM Days
    WHERE budget_date < @EndDate
  ),
  DayVersion AS (
    SELECT
      d.day_num,
      d.budget_date,
      COALESCE(rv_eff.version_id, rv_first.version_id) AS version_id
    FROM Days d
    OUTER APPLY (
      SELECT TOP 1 version_id
      FROM dbo.manpower_rate_versions
      WHERE tier_id = @TierId AND effective_from <= d.budget_date
      ORDER BY effective_from DESC
    ) rv_eff
    OUTER APPLY (
      SELECT TOP 1 version_id
      FROM dbo.manpower_rate_versions
      WHERE tier_id = @TierId
      ORDER BY effective_from ASC
    ) rv_first
  ),
  CellBase AS (
    SELECT
      dv.day_num,
      dv.budget_date,
      p.position_code,
      p.pay_basis,
      p.sort_order,
      rv.working_days_per_month,
      rv.shift_hours,
      rv.benefits_pct,
      rv.agency_sc_pct,
      ISNULL(@StoreTranspo, rv.default_transpo_daily) AS effective_transpo_daily,
      ISNULL(sro.basic_rate_override, ISNULL(rl.basic_rate, 0)) AS basic_rate,
      ISNULL(sro.premium_override, ISNULL(rl.position_premium, 0)) AS position_premium,
      ISNULL(sro.allowance_override, ISNULL(rl.monthly_allowance, 0)) AS monthly_allowance,
      ISNULL(rl.apply_agency_sc, p.default_apply_agency_sc) AS apply_agency_sc,
      ISNULL(db.headcount_mr, 0) AS headcount_mr,
      db.source_app,
      db.updated_by,
      db.updated_at,
      ISNULL(pl.plantilla_count, 0) AS plantilla_count,
      ISNULL(pl.existing_count, 0)  AS existing_count
    FROM DayVersion dv
    CROSS JOIN dbo.manpower_positions p
    INNER JOIN dbo.manpower_rate_versions rv ON rv.version_id = dv.version_id
    LEFT JOIN dbo.manpower_rate_lines rl
      ON rl.version_id = rv.version_id AND rl.position_code = p.position_code
    LEFT JOIN dbo.manpower_store_rate_overrides sro
      ON sro.location_name = @LocationName AND sro.position_code = p.position_code
    LEFT JOIN dbo.manpower_daily_budget db
      ON db.location_name = @LocationName AND db.budget_date = dv.budget_date AND db.position_code = p.position_code
    LEFT JOIN dbo.manpower_plantilla pl
      ON pl.location_name = @LocationName AND pl.position_code = p.position_code
    WHERE p.is_active = 1
  ),
  CellRates AS (
    SELECT
      cb.*,
      CASE
        WHEN cb.pay_basis = 'MONTHLY' THEN
          ROUND(
            ROUND(
              cb.basic_rate
              + (cb.basic_rate * cb.benefits_pct)
              + (CASE WHEN cb.apply_agency_sc = 1 THEN cb.basic_rate * cb.agency_sc_pct ELSE 0 END)
              + cb.monthly_allowance,
              2
            ) / NULLIF(CAST(cb.working_days_per_month AS DECIMAL(10,4)), 0),
            2
          )
        ELSE
          ROUND(
            cb.basic_rate
            + cb.position_premium
            + cb.effective_transpo_daily
            + (cb.basic_rate * cb.benefits_pct)
            + (CASE WHEN cb.apply_agency_sc = 1 THEN cb.basic_rate * cb.agency_sc_pct ELSE 0 END),
            2
          )
      END AS daily_rate
    FROM CellBase cb
  )
  INSERT INTO #DailyGrid (
    day_num, budget_date, position_code, sort_order,
    headcount_mr, shift_hours, man_hours, daily_rate, cs_php,
    plantilla_count, existing_count, exceeds_plantilla,
    source_app, updated_by, updated_at
  )
  SELECT
    cr.day_num,
    cr.budget_date,
    cr.position_code,
    cr.sort_order,
    cr.headcount_mr,
    cr.shift_hours,
    ROUND(cr.headcount_mr * cr.shift_hours, 2),
    cr.daily_rate,
    ROUND(cr.headcount_mr * cr.daily_rate, 2),
    cr.plantilla_count,
    cr.existing_count,
    CASE
      WHEN cr.headcount_mr > 0
       AND ((cr.plantilla_count > 0 AND cr.headcount_mr > cr.plantilla_count)
         OR (cr.plantilla_count = 0 AND cr.existing_count > 0 AND cr.headcount_mr > cr.existing_count))
      THEN CAST(1 AS BIT)
      ELSE CAST(0 AS BIT)
    END,
    cr.source_app,
    cr.updated_by,
    cr.updated_at
  FROM CellRates cr
  OPTION (MAXRECURSION 32);

  -- Actual daily POS Net Sales strictly from pre-aggregated dbo.agg_daily_revenuecenter
  CREATE TABLE #DailySales (
    budget_date      DATE          NOT NULL PRIMARY KEY,
    actual_net_sales DECIMAL(18,2) NOT NULL
  );

  IF OBJECT_ID(N'dbo.agg_daily_revenuecenter', N'U') IS NOT NULL
  BEGIN
    INSERT INTO #DailySales (budget_date, actual_net_sales)
    SELECT
      businessdate,
      SUM(netsales)
    FROM dbo.agg_daily_revenuecenter
    WHERE locationname = @LocationName
      AND businessdate BETWEEN @StartDate AND @EndDate
    GROUP BY businessdate;
  END

  -- Result Set 1: Per-day, per-position cells
  SELECT
    g.day_num,
    g.budget_date,
    g.position_code,
    g.headcount_mr,
    g.shift_hours,
    g.man_hours,
    g.daily_rate,
    g.cs_php,
    g.plantilla_count,
    g.existing_count,
    g.exceeds_plantilla,
    g.source_app,
    g.updated_by,
    g.updated_at
  FROM #DailyGrid g
  ORDER BY g.day_num ASC, g.sort_order ASC;

  -- Build daily summary temp table for Result Sets 2 & 3
  CREATE TABLE #DaySummary (
    day_num               INT           NOT NULL PRIMARY KEY,
    budget_date           DATE          NOT NULL,
    actual_net_sales      DECIMAL(18,2) NOT NULL,
    total_mr              INT           NOT NULL,
    total_mh              DECIMAL(12,2) NOT NULL,
    total_cs_php          DECIMAL(14,2) NOT NULL,
    cs_pct                DECIMAL(10,6) NULL,
    cs_status             VARCHAR(12)   NOT NULL,
    is_unencoded_sales_day BIT          NOT NULL,
    exceeds_plantilla_count INT         NOT NULL,
    primary_source_app    VARCHAR(20)   NULL,
    remarks               VARCHAR(250)  NULL
  );

  INSERT INTO #DaySummary
  SELECT
    g.day_num,
    g.budget_date,
    ISNULL(s.actual_net_sales, 0) AS actual_net_sales,
    SUM(g.headcount_mr) AS total_mr,
    SUM(g.man_hours) AS total_mh,
    SUM(g.cs_php) AS total_cs_php,
    CASE
      WHEN ISNULL(s.actual_net_sales, 0) > 0 AND SUM(g.headcount_mr) > 0
      THEN CAST(SUM(g.cs_php) / s.actual_net_sales AS DECIMAL(10,6))
      ELSE NULL
    END AS cs_pct,
    CASE
      WHEN ISNULL(s.actual_net_sales, 0) <= 0 OR SUM(g.headcount_mr) = 0 THEN 'NA'
      WHEN (SUM(g.cs_php) / s.actual_net_sales) <= @TargetCsPct THEN 'OK'
      WHEN (SUM(g.cs_php) / s.actual_net_sales) <= (@TargetCsPct + 0.0150) THEN 'WARNING'
      ELSE 'BREACH'
    END AS cs_status,
    CASE
      WHEN ISNULL(s.actual_net_sales, 0) > 0 AND SUM(g.headcount_mr) = 0
      THEN CAST(1 AS BIT)
      ELSE CAST(0 AS BIT)
    END AS is_unencoded_sales_day,
    SUM(CAST(g.exceeds_plantilla AS INT)) AS exceeds_plantilla_count,
    MAX(g.source_app) AS primary_source_app,
    MAX(rm.remarks) AS remarks
  FROM #DailyGrid g
  LEFT JOIN #DailySales s ON s.budget_date = g.budget_date
  LEFT JOIN dbo.manpower_daily_remarks rm
    ON rm.location_name = @LocationName AND rm.budget_date = g.budget_date
  GROUP BY g.day_num, g.budget_date, s.actual_net_sales;

  -- Result Set 2: Daily totals & status flags
  SELECT * FROM #DaySummary ORDER BY day_num ASC;

  -- Result Set 3: Month header & CS% integrity summary
  DECLARE @MatchedCs DECIMAL(18,2) = (
    SELECT ISNULL(SUM(total_cs_php), 0)
    FROM #DaySummary
    WHERE actual_net_sales > 0 AND total_mr > 0
  );
  DECLARE @MatchedSales DECIMAL(18,2) = (
    SELECT ISNULL(SUM(actual_net_sales), 0)
    FROM #DaySummary
    WHERE actual_net_sales > 0 AND total_mr > 0
  );
  DECLARE @MtdCsPct DECIMAL(10,6) = CASE WHEN @MatchedSales > 0 THEN CAST(@MatchedCs / @MatchedSales AS DECIMAL(10,6)) ELSE NULL END;

  SELECT
    @LocationName AS location_name,
    @Year AS budget_year,
    @Month AS budget_month,
    @TierId AS tier_id,
    @TierCode AS tier_code,
    @TierName AS tier_name,
    @TargetCsPct AS target_cs_pct,
    @IsLockedForDesktop AS is_locked_for_desktop,
    @LockOverride AS lock_override,
    @LockReason AS lock_reason,
    @MatchedCs AS matched_days_cs_php,
    @MatchedSales AS matched_days_net_sales,
    @MtdCsPct AS mtd_cs_pct,
    CASE
      WHEN @MtdCsPct IS NULL THEN 'NA'
      WHEN @MtdCsPct <= @TargetCsPct THEN 'OK'
      WHEN @MtdCsPct <= (@TargetCsPct + 0.0150) THEN 'WARNING'
      ELSE 'BREACH'
    END AS mtd_cs_status,
    (SELECT ISNULL(SUM(total_cs_php), 0) FROM #DaySummary) AS full_month_scheduled_cs_php,
    (SELECT ISNULL(SUM(total_mh), 0) FROM #DaySummary) AS full_month_mh,
    (SELECT ISNULL(SUM(actual_net_sales), 0) FROM #DaySummary) AS total_actual_net_sales,
    (SELECT COUNT(*) FROM #DaySummary WHERE actual_net_sales > 0 AND total_mr > 0) AS encoded_sales_days,
    (SELECT COUNT(*) FROM #DaySummary WHERE actual_net_sales > 0) AS total_sales_days,
    (SELECT COUNT(*) FROM #DaySummary WHERE is_unencoded_sales_day = 1) AS unencoded_sales_days,
    (SELECT ISNULL(SUM(exceeds_plantilla_count), 0) FROM #DaySummary) AS exceeds_plantilla_cells;

  -- Result Set 4: Per-position monthly totals & 26-day man-day sanity flags
  DECLARE @IsCompletedMonth BIT = CASE WHEN @EndDate < CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END;

  SELECT
    g.position_code,
    MAX(g.sort_order) AS sort_order,
    SUM(g.headcount_mr) AS total_mr,
    SUM(g.man_hours) AS total_mh,
    SUM(g.cs_php) AS total_cs_php,
    MAX(g.plantilla_count) AS plantilla_count,
    MAX(g.existing_count) AS existing_count,
    CASE
      WHEN MAX(g.existing_count) > 0 AND SUM(g.headcount_mr) > (MAX(g.existing_count) * 26)
      THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT)
    END AS is_over_26_mandays,
    CASE
      WHEN @IsCompletedMonth = 1 AND MAX(g.existing_count) > 0 AND SUM(g.headcount_mr) < (MAX(g.existing_count) * 20)
      THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT)
    END AS is_under_encoded_mandays
  FROM #DailyGrid g
  GROUP BY g.position_code
  ORDER BY MAX(g.sort_order) ASC;
END
GO

CREATE PROCEDURE dbo.usp_SaveManpowerDailyMonth
  @LocationName VARCHAR(50),
  @Year         INT,
  @Month        INT,
  @EntriesJson  NVARCHAR(MAX),
  @RemarksJson  NVARCHAR(MAX) = NULL,
  @SourceApp    VARCHAR(20) = 'web',
  @UpdatedBy    VARCHAR(50) = 'system'
AS
BEGIN
  SET NOCOUNT ON;

  IF @Month < 1 OR @Month > 12
    THROW 50001, 'Month must be between 1 and 12.', 1;

  IF @SourceApp NOT IN ('desktop', 'web')
    THROW 50002, 'Invalid source_app. Expected desktop or web.', 1;

  DECLARE @StartDate DATE = DATEFROMPARTS(@Year, @Month, 1);
  DECLARE @EndDate   DATE = EOMONTH(@StartDate);
  DECLARE @FirstOfCurrentMonth DATE = DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1);

  -- Enforce month-end lock for oracle-reporting-tool-desktop
  IF @SourceApp = 'desktop'
  BEGIN
    DECLARE @IsLocked BIT = CASE WHEN @StartDate < @FirstOfCurrentMonth THEN 1 ELSE 0 END;
    DECLARE @LockOverride BIT = (
      SELECT is_locked
      FROM dbo.manpower_month_locks
      WHERE location_name = @LocationName AND budget_year = @Year AND budget_month = @Month
    );
    IF @LockOverride IS NOT NULL SET @IsLocked = @LockOverride;

    IF @IsLocked = 1
      THROW 50010, 'This month is locked for Desktop encoding. Ask an Area Manager or Admin to adjust via Web.', 1;
  END

  BEGIN TRAN;
  BEGIN TRY
    IF @EntriesJson IS NOT NULL AND LEN(LTRIM(RTRIM(@EntriesJson))) > 2
    BEGIN
      ;WITH Parsed AS (
        SELECT
          TRY_CAST(j.budget_date AS DATE) AS budget_date,
          LTRIM(RTRIM(j.position_code)) AS position_code,
          ISNULL(j.headcount_mr, 0) AS headcount_mr
        FROM OPENJSON(@EntriesJson) WITH (
          budget_date   VARCHAR(20) '$.budgetDate',
          position_code VARCHAR(24) '$.positionCode',
          headcount_mr  INT         '$.headcountMr'
        ) j
        WHERE TRY_CAST(j.budget_date AS DATE) BETWEEN @StartDate AND @EndDate
          AND ISNULL(j.headcount_mr, 0) >= 0
      )
      MERGE dbo.manpower_daily_budget AS tgt
      USING (
        SELECT p.budget_date, p.position_code, p.headcount_mr
        FROM Parsed p
        INNER JOIN dbo.manpower_positions mp ON mp.position_code = p.position_code
      ) AS src
      ON tgt.location_name = @LocationName
         AND tgt.budget_date = src.budget_date
         AND tgt.position_code = src.position_code
      WHEN MATCHED AND src.headcount_mr = 0 THEN
        DELETE
      WHEN MATCHED THEN
        UPDATE SET
          headcount_mr = src.headcount_mr,
          source_app   = @SourceApp,
          updated_by   = @UpdatedBy,
          updated_at   = SYSDATETIME()
      WHEN NOT MATCHED AND src.headcount_mr > 0 THEN
        INSERT (location_name, budget_date, position_code, headcount_mr, source_app, updated_by, updated_at)
        VALUES (@LocationName, src.budget_date, src.position_code, src.headcount_mr, @SourceApp, @UpdatedBy, SYSDATETIME());
    END

    IF @RemarksJson IS NOT NULL AND LEN(LTRIM(RTRIM(@RemarksJson))) > 2
    BEGIN
      ;WITH ParsedRemarks AS (
        SELECT
          TRY_CAST(j.budget_date AS DATE) AS budget_date,
          NULLIF(LTRIM(RTRIM(j.remarks)), '') AS remarks
        FROM OPENJSON(@RemarksJson) WITH (
          budget_date VARCHAR(20)  '$.budgetDate',
          remarks     VARCHAR(250) '$.remarks'
        ) j
        WHERE TRY_CAST(j.budget_date AS DATE) BETWEEN @StartDate AND @EndDate
      )
      MERGE dbo.manpower_daily_remarks AS tgt
      USING ParsedRemarks AS src
      ON tgt.location_name = @LocationName AND tgt.budget_date = src.budget_date
      WHEN MATCHED AND src.remarks IS NULL THEN
        DELETE
      WHEN MATCHED THEN
        UPDATE SET
          remarks    = src.remarks,
          source_app = @SourceApp,
          updated_by = @UpdatedBy,
          updated_at = SYSDATETIME()
      WHEN NOT MATCHED AND src.remarks IS NOT NULL THEN
        INSERT (location_name, budget_date, remarks, source_app, updated_by, updated_at)
        VALUES (@LocationName, src.budget_date, src.remarks, @SourceApp, @UpdatedBy, SYSDATETIME());
    END

    COMMIT;
  END TRY
  BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    THROW;
  END CATCH
END
GO

CREATE PROCEDURE dbo.usp_GetManpowerOverview
  @Year                 INT,
  @Month                INT,
  @AllowedLocationsJson NVARCHAR(MAX) = NULL -- NULL = all active stores; JSON string array for scoped users
AS
BEGIN
  SET NOCOUNT ON;

  DECLARE @StartDate DATE = DATEFROMPARTS(@Year, @Month, 1);
  DECLARE @EndDate   DATE = EOMONTH(@StartDate);
  DECLARE @AsOfDate  DATE = @EndDate;
  DECLARE @DefaultTierId INT = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE tier_code = 'NCR' ORDER BY tier_id ASC);
  IF @DefaultTierId IS NULL
    SET @DefaultTierId = (SELECT TOP 1 tier_id FROM dbo.manpower_wage_tiers WHERE is_active = 1 ORDER BY tier_id ASC);

  CREATE TABLE #Stores (
    location_id     INT          NOT NULL,
    location_name   VARCHAR(50)  NOT NULL PRIMARY KEY,
    org_location_ref VARCHAR(50) NULL,
    tier_id         INT          NOT NULL,
    tier_code       VARCHAR(30)  NOT NULL,
    tier_name       VARCHAR(80)  NOT NULL,
    transpo_override DECIMAL(10,2) NULL,
    target_cs_pct   DECIMAL(5,4) NOT NULL
  );

  INSERT INTO #Stores
  SELECT
    l.LOCATIONID,
    LTRIM(RTRIM(l.LOCATIONNAME)) AS location_name,
    l.ORGLOCATIONREF,
    ISNULL(sc.tier_id, @DefaultTierId) AS tier_id,
    t.tier_code,
    t.tier_name,
    sc.transpo_allowance_daily,
    ISNULL(sc.target_cs_pct, 0.1500) AS target_cs_pct
  FROM dbo.dts_location l
  LEFT JOIN dbo.manpower_store_config sc ON sc.location_name = LTRIM(RTRIM(l.LOCATIONNAME))
  INNER JOIN dbo.manpower_wage_tiers t ON t.tier_id = ISNULL(sc.tier_id, @DefaultTierId)
  WHERE l.IsActive = 1
    AND l.access = 'Store'
    AND (
      @AllowedLocationsJson IS NULL
      OR EXISTS (
        SELECT 1
        FROM OPENJSON(@AllowedLocationsJson) j
        WHERE LTRIM(RTRIM(j.[value])) = LTRIM(RTRIM(l.LOCATIONNAME))
      )
    );

  -- Effective rate per store + position as of month end
  CREATE TABLE #StorePosRates (
    location_name VARCHAR(50)   NOT NULL,
    position_code VARCHAR(24)   NOT NULL,
    daily_rate    DECIMAL(12,2) NOT NULL,
    monthly_cost  DECIMAL(14,2) NOT NULL,
    PRIMARY KEY (location_name, position_code)
  );

  ;WITH StoreVer AS (
    SELECT
      s.location_name,
      s.tier_id,
      s.transpo_override,
      COALESCE(rv_eff.version_id, rv_first.version_id) AS version_id
    FROM #Stores s
    OUTER APPLY (
      SELECT TOP 1 version_id
      FROM dbo.manpower_rate_versions
      WHERE tier_id = s.tier_id AND effective_from <= @AsOfDate
      ORDER BY effective_from DESC
    ) rv_eff
    OUTER APPLY (
      SELECT TOP 1 version_id
      FROM dbo.manpower_rate_versions
      WHERE tier_id = s.tier_id
      ORDER BY effective_from ASC
    ) rv_first
  ),
  BaseRates AS (
    SELECT
      sv.location_name,
      p.position_code,
      p.pay_basis,
      rv.working_days_per_month,
      rv.benefits_pct,
      rv.agency_sc_pct,
      ISNULL(sv.transpo_override, rv.default_transpo_daily) AS eff_transpo,
      ISNULL(sro.basic_rate_override, ISNULL(rl.basic_rate, 0)) AS basic_rate,
      ISNULL(sro.premium_override, ISNULL(rl.position_premium, 0)) AS position_premium,
      ISNULL(sro.allowance_override, ISNULL(rl.monthly_allowance, 0)) AS monthly_allowance,
      ISNULL(rl.apply_agency_sc, p.default_apply_agency_sc) AS apply_agency_sc
    FROM StoreVer sv
    CROSS JOIN dbo.manpower_positions p
    INNER JOIN dbo.manpower_rate_versions rv ON rv.version_id = sv.version_id
    LEFT JOIN dbo.manpower_rate_lines rl
      ON rl.version_id = rv.version_id AND rl.position_code = p.position_code
    LEFT JOIN dbo.manpower_store_rate_overrides sro
      ON sro.location_name = sv.location_name AND sro.position_code = p.position_code
    WHERE p.is_active = 1
  )
  INSERT INTO #StorePosRates (location_name, position_code, daily_rate, monthly_cost)
  SELECT
    br.location_name,
    br.position_code,
    CASE
      WHEN br.pay_basis = 'MONTHLY' THEN
        ROUND(
          ROUND(
            br.basic_rate + (br.basic_rate * br.benefits_pct)
            + (CASE WHEN br.apply_agency_sc = 1 THEN br.basic_rate * br.agency_sc_pct ELSE 0 END)
            + br.monthly_allowance, 2
          ) / NULLIF(CAST(br.working_days_per_month AS DECIMAL(10,4)), 0), 2
        )
      ELSE
        ROUND(
          br.basic_rate + br.position_premium + br.eff_transpo
          + (br.basic_rate * br.benefits_pct)
          + (CASE WHEN br.apply_agency_sc = 1 THEN br.basic_rate * br.agency_sc_pct ELSE 0 END), 2
        )
    END AS daily_rate,
    CASE
      WHEN br.pay_basis = 'MONTHLY' THEN
        ROUND(
          br.basic_rate + (br.basic_rate * br.benefits_pct)
          + (CASE WHEN br.apply_agency_sc = 1 THEN br.basic_rate * br.agency_sc_pct ELSE 0 END)
          + br.monthly_allowance, 2
        )
      ELSE
        ROUND(
          ROUND(
            br.basic_rate + br.position_premium + br.eff_transpo
            + (br.basic_rate * br.benefits_pct)
            + (CASE WHEN br.apply_agency_sc = 1 THEN br.basic_rate * br.agency_sc_pct ELSE 0 END), 2
          ) * br.working_days_per_month, 2
        )
    END AS monthly_cost
  FROM BaseRates br;

  -- Plantilla rollup per store
  CREATE TABLE #PlantillaAgg (
    location_name           VARCHAR(50)   NOT NULL PRIMARY KEY,
    plantilla_hc            INT           NOT NULL,
    existing_hc             INT           NOT NULL,
    plantilla_monthly_cost  DECIMAL(18,2) NOT NULL,
    existing_monthly_cost   DECIMAL(18,2) NOT NULL
  );

  INSERT INTO #PlantillaAgg
  SELECT
    pl.location_name,
    SUM(pl.plantilla_count),
    SUM(pl.existing_count),
    SUM(pl.plantilla_count * ISNULL(r.monthly_cost, 0)),
    SUM(pl.existing_count * ISNULL(r.monthly_cost, 0))
  FROM dbo.manpower_plantilla pl
  INNER JOIN #Stores s ON s.location_name = pl.location_name
  LEFT JOIN #StorePosRates r
    ON r.location_name = pl.location_name AND r.position_code = pl.position_code
  GROUP BY pl.location_name;

  -- Daily actual sales + daily manpower per store/date for Matched-Days MTD CS%
  CREATE TABLE #DailyStoreStats (
    location_name    VARCHAR(50)   NOT NULL,
    budget_date      DATE          NOT NULL,
    actual_net_sales DECIMAL(18,2) NOT NULL,
    day_mr           INT           NOT NULL,
    day_cs_php       DECIMAL(18,2) NOT NULL,
    exceeds_pl_cnt   INT           NOT NULL,
    PRIMARY KEY (location_name, budget_date)
  );

  ;WITH SalesDay AS (
    SELECT
      LTRIM(RTRIM(locationname)) AS location_name,
      businessdate AS budget_date,
      SUM(netsales) AS actual_net_sales
    FROM dbo.agg_daily_revenuecenter
    WHERE businessdate BETWEEN @StartDate AND @EndDate
    GROUP BY LTRIM(RTRIM(locationname)), businessdate
  ),
  BudgetDay AS (
    SELECT
      db.location_name,
      db.budget_date,
      SUM(db.headcount_mr) AS day_mr,
      SUM(ROUND(db.headcount_mr * ISNULL(r.daily_rate, 0), 2)) AS day_cs_php,
      SUM(
        CASE
          WHEN db.headcount_mr > 0
           AND ((ISNULL(pl.plantilla_count, 0) > 0 AND db.headcount_mr > pl.plantilla_count)
             OR (ISNULL(pl.plantilla_count, 0) = 0 AND ISNULL(pl.existing_count, 0) > 0 AND db.headcount_mr > pl.existing_count))
          THEN 1 ELSE 0
        END
      ) AS exceeds_pl_cnt
    FROM dbo.manpower_daily_budget db
    INNER JOIN #Stores s ON s.location_name = db.location_name
    LEFT JOIN #StorePosRates r
      ON r.location_name = db.location_name AND r.position_code = db.position_code
    LEFT JOIN dbo.manpower_plantilla pl
      ON pl.location_name = db.location_name AND pl.position_code = db.position_code
    WHERE db.budget_date BETWEEN @StartDate AND @EndDate
    GROUP BY db.location_name, db.budget_date
  ),
  AllKeys AS (
    SELECT location_name, budget_date FROM SalesDay
    UNION
    SELECT location_name, budget_date FROM BudgetDay
  )
  INSERT INTO #DailyStoreStats
  SELECT
    k.location_name,
    k.budget_date,
    ISNULL(sd.actual_net_sales, 0),
    ISNULL(bd.day_mr, 0),
    ISNULL(bd.day_cs_php, 0),
    ISNULL(bd.exceeds_pl_cnt, 0)
  FROM AllKeys k
  INNER JOIN #Stores s ON s.location_name = k.location_name
  LEFT JOIN SalesDay sd ON sd.location_name = k.location_name AND sd.budget_date = k.budget_date
  LEFT JOIN BudgetDay bd ON bd.location_name = k.location_name AND bd.budget_date = k.budget_date;

  ;WITH StoreDailyRollup AS (
    SELECT
      location_name,
      SUM(CASE WHEN actual_net_sales > 0 AND day_mr > 0 THEN day_cs_php ELSE 0 END) AS matched_cs_php,
      SUM(CASE WHEN actual_net_sales > 0 AND day_mr > 0 THEN actual_net_sales ELSE 0 END) AS matched_net_sales,
      SUM(day_cs_php) AS scheduled_month_cs_php,
      SUM(actual_net_sales) AS total_actual_net_sales,
      SUM(CASE WHEN actual_net_sales > 0 AND day_mr > 0 THEN 1 ELSE 0 END) AS encoded_sales_days,
      SUM(CASE WHEN actual_net_sales > 0 THEN 1 ELSE 0 END) AS total_sales_days,
      SUM(CASE WHEN actual_net_sales > 0 AND day_mr = 0 THEN 1 ELSE 0 END) AS unencoded_sales_days,
      SUM(exceeds_pl_cnt) AS exceeds_plantilla_cells
    FROM #DailyStoreStats
    GROUP BY location_name
  )
  SELECT
    s.location_id,
    s.location_name,
    s.org_location_ref,
    s.tier_id,
    s.tier_code,
    s.tier_name,
    s.target_cs_pct,
    ISNULL(pa.plantilla_hc, 0) AS plantilla_hc,
    ISNULL(pa.existing_hc, 0) AS existing_hc,
    ISNULL(pa.existing_hc, 0) - ISNULL(pa.plantilla_hc, 0) AS headcount_gap,
    ISNULL(pa.plantilla_monthly_cost, 0) AS plantilla_monthly_cost,
    ISNULL(pa.existing_monthly_cost, 0) AS existing_monthly_cost,
    ISNULL(dr.matched_cs_php, 0) AS matched_cs_php,
    ISNULL(dr.matched_net_sales, 0) AS matched_net_sales,
    ISNULL(dr.scheduled_month_cs_php, 0) AS scheduled_month_cs_php,
    ISNULL(dr.total_actual_net_sales, 0) AS total_actual_net_sales,
    CASE
      WHEN ISNULL(dr.matched_net_sales, 0) > 0
      THEN CAST(dr.matched_cs_php / dr.matched_net_sales AS DECIMAL(10,6))
      ELSE NULL
    END AS mtd_cs_pct,
    CASE
      WHEN ISNULL(dr.matched_net_sales, 0) <= 0 THEN 'NA'
      WHEN (dr.matched_cs_php / dr.matched_net_sales) <= s.target_cs_pct THEN 'OK'
      WHEN (dr.matched_cs_php / dr.matched_net_sales) <= (s.target_cs_pct + 0.0150) THEN 'WARNING'
      ELSE 'BREACH'
    END AS mtd_cs_status,
    CASE
      WHEN ISNULL(dr.total_actual_net_sales, 0) > 0 AND ISNULL(pa.existing_monthly_cost, 0) > 0
      THEN CAST(pa.existing_monthly_cost / dr.total_actual_net_sales AS DECIMAL(10,6))
      ELSE NULL
    END AS plantilla_existing_cs_pct,
    ISNULL(dr.encoded_sales_days, 0) AS encoded_sales_days,
    ISNULL(dr.total_sales_days, 0) AS total_sales_days,
    ISNULL(dr.unencoded_sales_days, 0) AS unencoded_sales_days,
    ISNULL(dr.exceeds_plantilla_cells, 0) AS exceeds_plantilla_cells
  FROM #Stores s
  LEFT JOIN #PlantillaAgg pa ON pa.location_name = s.location_name
  LEFT JOIN StoreDailyRollup dr ON dr.location_name = s.location_name
  ORDER BY s.location_name ASC;
END
GO
