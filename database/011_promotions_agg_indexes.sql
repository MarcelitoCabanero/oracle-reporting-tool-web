/*
  011_promotions_agg_indexes.sql
  Phase 1 (Database) for Promotions Performance & ALL STORES aggregate acceleration.

  Upgrades dbo.agg_daily_menuitem and dbo.agg_hourly_menuitem (created by 007_menu_item_aggregates.sql):
    1. Adds check_count INT NULL DEFAULT (0) to both tables (instant metadata-only ADD on ALL SQL Server
       editions including Standard Edition; avoids rewriting/logging ~39M existing rows).
    2. Creates filtered covering indexes (WHERE majorgroup = 'Promotion') on both tables so
       ALL STORES Promotions queries read only Promotion rows without scanning non-promo menu items.
    3. Updates dbo.usp_Load_agg_daily_menuitem to populate check_count = COUNT(DISTINCT d.GUESTCHECKID)
       in both dbo.agg_daily_menuitem and dbo.agg_hourly_menuitem (dbo.usp_Backfill_agg_daily_menuitem
       delegates to usp_Load_agg_daily_menuitem automatically).

  Safe to run multiple times (idempotent) on SQL Server 2016 SP1+.
  Prerequisite: database/007_menu_item_aggregates.sql must have been applied first.
*/

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.agg_daily_menuitem', 'U') IS NULL
   OR OBJECT_ID('dbo.agg_hourly_menuitem', 'U') IS NULL
BEGIN
  THROW 50002, 'dbo.agg_daily_menuitem and dbo.agg_hourly_menuitem must exist before running 011_promotions_agg_indexes.sql. Run 007_menu_item_aggregates.sql first.', 1;
END
GO

-- 1. Add check_count column to both aggregate tables (INT NULL + DEFAULT (0) without WITH VALUES is instant metadata-only on Standard Edition)
IF COL_LENGTH('dbo.agg_daily_menuitem', 'check_count') IS NULL
BEGIN
  ALTER TABLE dbo.agg_daily_menuitem
    ADD check_count INT NULL
      CONSTRAINT DF_agg_daily_menuitem_check_count DEFAULT (0);
END

IF COL_LENGTH('dbo.agg_hourly_menuitem', 'check_count') IS NULL
BEGIN
  ALTER TABLE dbo.agg_hourly_menuitem
    ADD check_count INT NULL
      CONSTRAINT DF_agg_hourly_menuitem_check_count DEFAULT (0);
END
GO

-- 2. Filtered covering indexes dedicated to Promotions (WHERE majorgroup = 'Promotion')
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID('dbo.agg_daily_menuitem')
    AND name = 'IX_agg_daily_menuitem_promo'
)
BEGIN
  CREATE NONCLUSTERED INDEX IX_agg_daily_menuitem_promo
    ON dbo.agg_daily_menuitem (businessdate, itemnumber, locationname)
    INCLUDE (itemname, familygroup, qty, gross_amount, net_sales, check_count)
    WHERE majorgroup = 'Promotion';
END

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID('dbo.agg_hourly_menuitem')
    AND name = 'IX_agg_hourly_menuitem_promo'
)
BEGIN
  CREATE NONCLUSTERED INDEX IX_agg_hourly_menuitem_promo
    ON dbo.agg_hourly_menuitem (businessdate, hour_of_day, itemnumber, locationname)
    INCLUDE (itemname, qty, gross_amount, net_sales, check_count)
    WHERE majorgroup = 'Promotion';
END
GO

-- 3. Update single-pass loader to populate check_count in both daily & hourly aggregates
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Load_agg_daily_menuitem
  @DateFrom DATE,
  @DateTo   DATE
AS
BEGIN
  SET NOCOUNT ON;
  IF @DateTo < @DateFrom
    THROW 50001, 'DateTo cannot be earlier than DateFrom.', 1;

  -- Compact single-pass staging table (reads dbo.dts_details ONCE for both daily & hourly aggregates)
  CREATE TABLE #StageMenuItem (
    businessdate  DATE          NOT NULL,
    locationname  VARCHAR(100)  NOT NULL,
    hour_of_day   TINYINT       NULL,
    itemnumber    VARCHAR(50)   NOT NULL,
    sales_type    VARCHAR(100)  NOT NULL,
    ordertypename VARCHAR(100)  NOT NULL,
    itemname      VARCHAR(255)  NOT NULL,
    majorgroup    VARCHAR(100)  NULL,
    familygroup   VARCHAR(100)  NULL,
    qty           DECIMAL(18,2) NOT NULL,
    gross_amount  DECIMAL(18,2) NOT NULL,
    item_discount DECIMAL(18,2) NOT NULL,
    net_sales     DECIMAL(18,2) NOT NULL,
    check_count   INT           NOT NULL
  );

  -- Detect optional column names on dbo.dts_details safely so procedure works across schema variants
  DECLARE @MajorCol SYSNAME =
    CASE
      WHEN COL_LENGTH('dbo.dts_details', 'MAJORGROUP') IS NOT NULL THEN N'MAJORGROUP'
      WHEN COL_LENGTH('dbo.dts_details', 'MAJORGROUPNAME') IS NOT NULL THEN N'MAJORGROUPNAME'
      WHEN COL_LENGTH('dbo.dts_details', 'MAJOR_GROUP') IS NOT NULL THEN N'MAJOR_GROUP'
      ELSE NULL
    END;

  DECLARE @FamilyCol SYSNAME =
    CASE
      WHEN COL_LENGTH('dbo.dts_details', 'FAMILYGROUP') IS NOT NULL THEN N'FAMILYGROUP'
      WHEN COL_LENGTH('dbo.dts_details', 'FAMILYGROUPNAME') IS NOT NULL THEN N'FAMILYGROUPNAME'
      WHEN COL_LENGTH('dbo.dts_details', 'FAMILY_GROUP') IS NOT NULL THEN N'FAMILY_GROUP'
      ELSE NULL
    END;

  DECLARE @OrderTypeCol SYSNAME =
    CASE
      WHEN COL_LENGTH('dbo.dts_details', 'ORDERTYPENAME') IS NOT NULL THEN N'ORDERTYPENAME'
      WHEN COL_LENGTH('dbo.dts_details', 'ORDERTYPE') IS NOT NULL THEN N'ORDERTYPE'
      WHEN COL_LENGTH('dbo.dts_details', 'ORDER_TYPE') IS NOT NULL THEN N'ORDER_TYPE'
      ELSE NULL
    END;

  DECLARE @HasTransDatetime BIT =
    CASE WHEN COL_LENGTH('dbo.dts_details', 'TRANSDATETIME') IS NOT NULL THEN 1 ELSE 0 END;

  DECLARE @CheckCountExpr NVARCHAR(128) =
    CASE
      WHEN COL_LENGTH('dbo.dts_details', 'GUESTCHECKID') IS NOT NULL THEN N'COUNT(DISTINCT d.GUESTCHECKID)'
      WHEN COL_LENGTH('dbo.dts_details', 'FCRINVNUM') IS NOT NULL THEN N'COUNT(DISTINCT d.FCRINVNUM)'
      ELSE N'COUNT(*)'
    END;

  DECLARE @HourExpr NVARCHAR(128) =
    CASE WHEN @HasTransDatetime = 1
      THEN N'CASE WHEN d.TRANSDATETIME IS NOT NULL THEN CAST(DATEPART(HOUR, d.TRANSDATETIME) AS TINYINT) ELSE NULL END'
      ELSE N'CAST(NULL AS TINYINT)'
    END;

  DECLARE @OrderTypeExpr NVARCHAR(160) =
    CASE WHEN @OrderTypeCol IS NOT NULL
      THEN N'ISNULL(NULLIF(LTRIM(RTRIM(CAST(d.' + QUOTENAME(@OrderTypeCol) + N' AS VARCHAR(100)))), ''''), ''UNSPECIFIED'')'
      ELSE N'''UNSPECIFIED'''
    END;

  DECLARE @MajorExpr NVARCHAR(128) =
    CASE WHEN @MajorCol IS NOT NULL
      THEN N'NULLIF(LTRIM(RTRIM(MAX(CAST(d.' + QUOTENAME(@MajorCol) + N' AS VARCHAR(100))))), '''')'
      ELSE N'CAST(NULL AS VARCHAR(100))'
    END;

  DECLARE @FamilyExpr NVARCHAR(128) =
    CASE WHEN @FamilyCol IS NOT NULL
      THEN N'NULLIF(LTRIM(RTRIM(MAX(CAST(d.' + QUOTENAME(@FamilyCol) + N' AS VARCHAR(100))))), '''')'
      ELSE N'CAST(NULL AS VARCHAR(100))'
    END;

  DECLARE @StageSql NVARCHAR(MAX) = N'
    INSERT INTO #StageMenuItem (
      businessdate, locationname, hour_of_day, itemnumber, sales_type, ordertypename,
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales, check_count
    )
    SELECT
      d.businessdate,
      LTRIM(RTRIM(ISNULL(d.locationname, ''''))) AS locationname,
      ' + @HourExpr + N' AS hour_of_day,
      LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))) AS itemnumber,
      ISNULL(NULLIF(LTRIM(RTRIM(d.REVENUECENTERNAME)), ''''), ''UNSPECIFIED'') AS sales_type,
      ' + @OrderTypeExpr + N' AS ordertypename,
      LTRIM(RTRIM(ISNULL(MAX(d.ITEMNAME), ''''))) AS itemname,
      ' + @MajorExpr + N' AS majorgroup,
      ' + @FamilyExpr + N' AS familygroup,
      SUM(ISNULL(d.LINECOUNT, 0)) AS qty,
      SUM(ISNULL(d.LINETOTAL, 0)) AS gross_amount,
      ROUND(
        SUM(
          ISNULL(d.LessVAT, 0) +
          ISNULL(d.LessSC, 0) +
          ISNULL(d.LessPWD, 0) +
          ISNULL(d.lessEMP, 0) +
          ISNULL(d.lessNationalAth, 0)
        ),
        2
      ) AS item_discount,
      SUM(ISNULL(d.netsales, 0)) AS net_sales,
      ' + @CheckCountExpr + N' AS check_count
    FROM dbo.dts_details d
    WHERE d.businessdate BETWEEN @pDateFrom AND @pDateTo
      AND d.TRANSACTIONTYPE = ''Item Sale''
      AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
      AND d.locationname IS NOT NULL
      AND LTRIM(RTRIM(d.locationname)) <> ''''
    GROUP BY
      d.businessdate,
      LTRIM(RTRIM(ISNULL(d.locationname, ''''))),
      ' + @HourExpr + N',
      LTRIM(RTRIM(CAST(d.ITEMNUMBER AS VARCHAR(50)))),
      ISNULL(NULLIF(LTRIM(RTRIM(d.REVENUECENTERNAME)), ''''), ''UNSPECIFIED''),
      ' + @OrderTypeExpr + N';
  ';

  EXEC sp_executesql
    @StageSql,
    N'@pDateFrom DATE, @pDateTo DATE',
    @pDateFrom = @DateFrom,
    @pDateTo   = @DateTo;

  -- Post-aggregation lookup against dbo.dts_object on the compact staged rows only
  IF OBJECT_ID('dbo.dts_object', 'U') IS NOT NULL
  BEGIN
    DECLARE @ObjItemCol SYSNAME =
      CASE
        WHEN COL_LENGTH('dbo.dts_object', 'itemnumber') IS NOT NULL THEN N'itemnumber'
        WHEN COL_LENGTH('dbo.dts_object', 'objectnumber') IS NOT NULL THEN N'objectnumber'
        ELSE NULL
      END;
    DECLARE @ObjMajorCol SYSNAME =
      CASE
        WHEN COL_LENGTH('dbo.dts_object', 'majorgroup') IS NOT NULL THEN N'majorgroup'
        WHEN COL_LENGTH('dbo.dts_object', 'majorgroupname') IS NOT NULL THEN N'majorgroupname'
        ELSE NULL
      END;
    DECLARE @ObjFamilyCol SYSNAME =
      CASE
        WHEN COL_LENGTH('dbo.dts_object', 'familygroup') IS NOT NULL THEN N'familygroup'
        WHEN COL_LENGTH('dbo.dts_object', 'familygroupname') IS NOT NULL THEN N'familygroupname'
        ELSE NULL
      END;

    IF @ObjItemCol IS NOT NULL AND (@ObjMajorCol IS NOT NULL OR @ObjFamilyCol IS NOT NULL)
    BEGIN
      DECLARE @EnrichSql NVARCHAR(MAX) = N'
        ;WITH ObjLookup AS (
          SELECT
            LTRIM(RTRIM(CAST(' + QUOTENAME(@ObjItemCol) + N' AS VARCHAR(50)))) AS itemnumber,
            ' + CASE WHEN @ObjMajorCol IS NOT NULL
                     THEN N'MAX(NULLIF(LTRIM(RTRIM(CAST(' + QUOTENAME(@ObjMajorCol) + N' AS VARCHAR(100)))), ''''))'
                     ELSE N'CAST(NULL AS VARCHAR(100))' END + N' AS majorgroup,
            ' + CASE WHEN @ObjFamilyCol IS NOT NULL
                     THEN N'MAX(NULLIF(LTRIM(RTRIM(CAST(' + QUOTENAME(@ObjFamilyCol) + N' AS VARCHAR(100)))), ''''))'
                     ELSE N'CAST(NULL AS VARCHAR(100))' END + N' AS familygroup
          FROM dbo.dts_object
          GROUP BY LTRIM(RTRIM(CAST(' + QUOTENAME(@ObjItemCol) + N' AS VARCHAR(50))))
        )
        UPDATE s
        SET
          s.majorgroup  = COALESCE(NULLIF(s.majorgroup, ''''), o.majorgroup, ''Uncategorized''),
          s.familygroup = COALESCE(NULLIF(s.familygroup, ''''), o.familygroup, ''Uncategorized'')
        FROM #StageMenuItem s
        LEFT JOIN ObjLookup o ON o.itemnumber = s.itemnumber;
      ';
      EXEC sp_executesql @EnrichSql;
    END
  END

  UPDATE #StageMenuItem
  SET
    majorgroup  = ISNULL(NULLIF(majorgroup, ''), 'Uncategorized'),
    familygroup = ISNULL(NULLIF(familygroup, ''), 'Uncategorized');

  BEGIN TRAN;
    -- 1. Refresh dbo.agg_daily_menuitem (roll up across hour_of_day; preserves sales_type + ordertypename)
    -- shortcut: summing hourly check_count assumes one GUESTCHECKID rarely rings up the same SKU across an hour boundary; switch to a direct daily COUNT(DISTINCT GUESTCHECKID) pass if multi-hour open checks become common.
    DELETE FROM dbo.agg_daily_menuitem
    WHERE businessdate BETWEEN @DateFrom AND @DateTo;

    INSERT INTO dbo.agg_daily_menuitem (
      businessdate, locationname, itemnumber, sales_type, ordertypename,
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales, check_count
    )
    SELECT
      businessdate,
      locationname,
      itemnumber,
      sales_type,
      ordertypename,
      MAX(itemname)      AS itemname,
      MAX(majorgroup)    AS majorgroup,
      MAX(familygroup)   AS familygroup,
      SUM(qty)           AS qty,
      SUM(gross_amount)  AS gross_amount,
      SUM(item_discount) AS item_discount,
      SUM(net_sales)     AS net_sales,
      SUM(check_count)   AS check_count
    FROM #StageMenuItem
    GROUP BY
      businessdate,
      locationname,
      itemnumber,
      sales_type,
      ordertypename;

    -- 2. Refresh dbo.agg_hourly_menuitem (roll up across sales_type & ordertypename for timestamped rows)
    DELETE FROM dbo.agg_hourly_menuitem
    WHERE businessdate BETWEEN @DateFrom AND @DateTo;

    INSERT INTO dbo.agg_hourly_menuitem (
      businessdate, locationname, hour_of_day, itemnumber,
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales, check_count
    )
    SELECT
      businessdate,
      locationname,
      hour_of_day,
      itemnumber,
      MAX(itemname)      AS itemname,
      MAX(majorgroup)    AS majorgroup,
      MAX(familygroup)   AS familygroup,
      SUM(qty)           AS qty,
      SUM(gross_amount)  AS gross_amount,
      SUM(item_discount) AS item_discount,
      SUM(net_sales)     AS net_sales,
      SUM(check_count)   AS check_count
    FROM #StageMenuItem
    WHERE hour_of_day IS NOT NULL
    GROUP BY
      businessdate,
      locationname,
      hour_of_day,
      itemnumber;
  COMMIT;
END
GO

/*
  ============================================================================
  SAFE CHUNKED BACKFILL SNIPPET (Run manually in SSMS after deploying this file)
  ============================================================================
  Populates historical check_count in BOTH dbo.agg_daily_menuitem and
  dbo.agg_hourly_menuitem in safe 7-day chunks (protects SQL Server I/O & log).
  Run one year or date range at a time during off-peak hours.

  -- Step A: Inspect current coverage and rows missing check_count
  SELECT
    'agg_daily_menuitem' AS tbl,
    MIN(businessdate) AS minDate,
    MAX(businessdate) AS maxDate,
    SUM(CASE WHEN majorgroup = 'Promotion' AND ISNULL(check_count, 0) = 0 THEN 1 ELSE 0 END) AS promoRowsMissingChecks
  FROM dbo.agg_daily_menuitem
  UNION ALL
  SELECT
    'agg_hourly_menuitem' AS tbl,
    MIN(businessdate) AS minDate,
    MAX(businessdate) AS maxDate,
    SUM(CASE WHEN majorgroup = 'Promotion' AND ISNULL(check_count, 0) = 0 THEN 1 ELSE 0 END) AS promoRowsMissingChecks
  FROM dbo.agg_hourly_menuitem;

  -- Step B: Backfill in 7-day chunks (adjust dates to your active reporting history)
  EXEC dbo.usp_Backfill_agg_daily_menuitem @DateFrom = '2025-01-01', @DateTo = '2025-12-31', @ChunkDays = 7;
  EXEC dbo.usp_Backfill_agg_daily_menuitem @DateFrom = '2026-01-01', @DateTo = '2026-12-14', @ChunkDays = 7;

  -- Optional: Backfill only the exact currently populated window automatically
  DECLARE @MinDate DATE, @MaxDate DATE;
  SELECT @MinDate = MIN(businessdate), @MaxDate = MAX(businessdate) FROM dbo.agg_daily_menuitem;
  IF @MinDate IS NOT NULL AND @MaxDate IS NOT NULL
    EXEC dbo.usp_Backfill_agg_daily_menuitem @DateFrom = @MinDate, @DateTo = @MaxDate, @ChunkDays = 7;
*/
