/*
  007_menu_item_aggregates.sql
  Daily & Hourly Menu Item pre-aggregates for fast ALL STORES reporting against ~200M-row dbo.dts_details.

  Creates / Upgrades:
    dbo.agg_daily_menuitem              - daily qty / gross / discount / net sales per store, item, sales_type (REVENUECENTERNAME), ordertypename
                                          Powers: Menu Item by Sales Type, Menu Item by FOC (sales_type = 'FOC WASTE'), and Menu Item Summary!
    dbo.agg_hourly_menuitem             - hourly (0..23 from TRANSDATETIME) qty / gross / discount / net sales per store, item
                                          Powers: Hourly Sold Trend & Performance (including Sales Target category breakdown)!
    dbo.usp_Load_agg_daily_menuitem     - single-pass loader refreshing BOTH tables for @DateFrom..@DateTo
    dbo.usp_Backfill_agg_daily_menuitem - safe chunked backfill helper (default 7-day chunks)

  Matches Menu Item business rules:
    TRANSACTIONTYPE = 'Item Sale'
    ITEMNUMBER NOT IN (9801, 9802, 9803)
    sales_type    = REVENUECENTERNAME (e.g. NORMAL, DEL-FP, DEL-GRB, FOC WASTE)
    ordertypename = ORDERTYPENAME (e.g. FOC Mktg Photoshoot, FOC Mktg Sampling, FOC Mktg Package, FOC Mktg Promotion)
    item_discount = ROUND(SUM(LessVAT + LessSC + LessPWD + lessEMP + lessNationalAth), 2)

  One-time chunked backfill example (run in SSMS — safe 7-day chunks protect server I/O & log):
    EXEC dbo.usp_Backfill_agg_daily_menuitem '2025-01-01', '2026-12-03', 7;

  Nightly SQL Agent job example (reload last 3 days to capture late corrections):
    DECLARE @From DATE = DATEADD(DAY, -3, CAST(GETDATE() AS DATE));
    DECLARE @To   DATE = DATEADD(DAY, -1, CAST(GETDATE() AS DATE));
    EXEC dbo.usp_Load_agg_daily_menuitem @From, @To;
*/

IF OBJECT_ID('dbo.agg_daily_menuitem', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.agg_daily_menuitem (
    businessdate  DATE          NOT NULL,
    locationname  VARCHAR(100)  NOT NULL,
    itemnumber    VARCHAR(50)   NOT NULL,
    sales_type    VARCHAR(100)  NOT NULL, -- REVENUECENTERNAME
    ordertypename VARCHAR(100)  NOT NULL CONSTRAINT DF_agg_daily_menuitem_ordertypename DEFAULT (''),
    itemname      VARCHAR(255)  NOT NULL DEFAULT '',
    majorgroup    VARCHAR(100)  NOT NULL DEFAULT 'Uncategorized',
    familygroup   VARCHAR(100)  NOT NULL DEFAULT 'Uncategorized',
    qty           DECIMAL(18,2) NOT NULL DEFAULT 0,
    gross_amount  DECIMAL(18,2) NOT NULL DEFAULT 0,
    item_discount DECIMAL(18,2) NOT NULL DEFAULT 0,
    net_sales     DECIMAL(18,2) NOT NULL DEFAULT 0,
    loaded_at     DATETIME      NOT NULL DEFAULT GETDATE(),
    CONSTRAINT PK_agg_daily_menuitem
      PRIMARY KEY CLUSTERED (businessdate, locationname, itemnumber, sales_type, ordertypename)
  );

  CREATE NONCLUSTERED INDEX IX_agg_daily_menuitem_loc_date
    ON dbo.agg_daily_menuitem (locationname, businessdate)
    INCLUDE (itemnumber, sales_type, ordertypename, itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales);
END
ELSE IF COL_LENGTH('dbo.agg_daily_menuitem', 'ordertypename') IS NULL
BEGIN
  -- Idempotent in-place upgrade if dbo.agg_daily_menuitem was created before ordertypename was added
  IF EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.agg_daily_menuitem')
      AND name = 'IX_agg_daily_menuitem_loc_date'
  )
    DROP INDEX IX_agg_daily_menuitem_loc_date ON dbo.agg_daily_menuitem;

  IF EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.agg_daily_menuitem')
      AND name = 'PK_agg_daily_menuitem'
  )
    ALTER TABLE dbo.agg_daily_menuitem DROP CONSTRAINT PK_agg_daily_menuitem;

  ALTER TABLE dbo.agg_daily_menuitem
    ADD ordertypename VARCHAR(100) NOT NULL
      CONSTRAINT DF_agg_daily_menuitem_ordertypename DEFAULT ('');

  ALTER TABLE dbo.agg_daily_menuitem
    ADD CONSTRAINT PK_agg_daily_menuitem
      PRIMARY KEY CLUSTERED (businessdate, locationname, itemnumber, sales_type, ordertypename);

  CREATE NONCLUSTERED INDEX IX_agg_daily_menuitem_loc_date
    ON dbo.agg_daily_menuitem (locationname, businessdate)
    INCLUDE (itemnumber, sales_type, ordertypename, itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales);
END
GO

-- Filtered nonclustered index for instant Marketing FOC queries (sales_type = 'FOC WASTE')
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID('dbo.agg_daily_menuitem')
    AND name = 'IX_agg_daily_menuitem_foc'
)
BEGIN
  CREATE NONCLUSTERED INDEX IX_agg_daily_menuitem_foc
    ON dbo.agg_daily_menuitem (businessdate, ordertypename, locationname)
    INCLUDE (itemnumber, itemname, qty, gross_amount, item_discount, net_sales)
    WHERE sales_type = 'FOC WASTE';
END
GO

IF OBJECT_ID('dbo.agg_hourly_menuitem', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.agg_hourly_menuitem (
    businessdate  DATE          NOT NULL,
    locationname  VARCHAR(100)  NOT NULL,
    hour_of_day   TINYINT       NOT NULL, -- 0..23 derived from DATEPART(HOUR, TRANSDATETIME)
    itemnumber    VARCHAR(50)   NOT NULL,
    itemname      VARCHAR(255)  NOT NULL DEFAULT '',
    majorgroup    VARCHAR(100)  NOT NULL DEFAULT 'Uncategorized',
    familygroup   VARCHAR(100)  NOT NULL DEFAULT 'Uncategorized',
    qty           DECIMAL(18,2) NOT NULL DEFAULT 0,
    gross_amount  DECIMAL(18,2) NOT NULL DEFAULT 0,
    item_discount DECIMAL(18,2) NOT NULL DEFAULT 0,
    net_sales     DECIMAL(18,2) NOT NULL DEFAULT 0,
    loaded_at     DATETIME      NOT NULL DEFAULT GETDATE(),
    CONSTRAINT PK_agg_hourly_menuitem
      PRIMARY KEY CLUSTERED (businessdate, locationname, hour_of_day, itemnumber)
  );

  CREATE NONCLUSTERED INDEX IX_agg_hourly_menuitem_loc_date
    ON dbo.agg_hourly_menuitem (locationname, businessdate, hour_of_day)
    INCLUDE (itemnumber, itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales);
END
GO

CREATE PROCEDURE dbo.usp_Load_agg_daily_menuitem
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
    net_sales     DECIMAL(18,2) NOT NULL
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
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales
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
      SUM(ISNULL(d.netsales, 0)) AS net_sales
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
    DELETE FROM dbo.agg_daily_menuitem
    WHERE businessdate BETWEEN @DateFrom AND @DateTo;

    INSERT INTO dbo.agg_daily_menuitem (
      businessdate, locationname, itemnumber, sales_type, ordertypename,
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales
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
      SUM(net_sales)     AS net_sales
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
      itemname, majorgroup, familygroup, qty, gross_amount, item_discount, net_sales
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
      SUM(net_sales)     AS net_sales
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

CREATE PROCEDURE dbo.usp_Backfill_agg_daily_menuitem
  @DateFrom  DATE,
  @DateTo    DATE,
  @ChunkDays INT = 7
AS
BEGIN
  SET NOCOUNT ON;
  IF @DateTo < @DateFrom
    THROW 50001, 'DateTo cannot be earlier than DateFrom.', 1;
  IF @ChunkDays IS NULL OR @ChunkDays < 1
    SET @ChunkDays = 7;

  DECLARE @ChunkStart DATE = @DateFrom;
  DECLARE @ChunkEnd   DATE;
  DECLARE @Msg        NVARCHAR(200);

  WHILE @ChunkStart <= @DateTo
  BEGIN
    SET @ChunkEnd = DATEADD(DAY, @ChunkDays - 1, @ChunkStart);
    IF @ChunkEnd > @DateTo SET @ChunkEnd = @DateTo;

    SET @Msg = N'Loading agg_daily_menuitem + agg_hourly_menuitem for '
      + CONVERT(NVARCHAR(10), @ChunkStart, 23) + N' to '
      + CONVERT(NVARCHAR(10), @ChunkEnd, 23) + N'...';
    RAISERROR(@Msg, 0, 1) WITH NOWAIT;

    EXEC dbo.usp_Load_agg_daily_menuitem @DateFrom = @ChunkStart, @DateTo = @ChunkEnd;

    SET @ChunkStart = DATEADD(DAY, 1, @ChunkEnd);
  END

  RAISERROR(N'Backfill completed successfully.', 0, 1) WITH NOWAIT;
END
GO
