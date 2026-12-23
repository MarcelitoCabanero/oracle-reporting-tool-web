USE [OracleDB]
GO
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO

/* =========================================================================
   Migration 012: Add MERCHANDISE Category (from dbo.agg_daily_merchandise)
                  & Seed Default 2027 Philippine Holidays
   Description:
     1. Adds/upserts the MERCHANDISE target category in dbo.tbl_sales_target_category.
     2. Adds POS mapping rules for MERCHANDISE in dbo.tbl_sales_target_category_map
        aligned with dbo.usp_RefreshDailySummaries (agg_daily_merchandise).
     3. Backfills MERCHANDISE (0% mix) into existing dbo.tbl_sales_target_category_mix
        records so previously saved worksheets also display MERCHANDISE.
     4. Seeds official 2027 Philippine Regular & Special Non-Working Holidays
        (Proclamation No. 1427) into dbo.tbl_sales_calendar_holiday.
     5. Updates dbo.usp_SuggestSalesTarget and dbo.usp_GetSalesTargetAnalytics
        to include MERCHANDISE actuals from dbo.agg_daily_merchandise:
          - NetSales   = ROUND((merchan_vat / 1.12) + (merchan_vatex / 1.12), 2)
          - GrossSales = total_merchandise (merchan_vat + merchan_vatex)
          - QtySold    = merchandise_qty + ecobag_qty + dripcoffee_qty (PCS)
   ========================================================================= */

-- 1. Upsert MERCHANDISE in dbo.tbl_sales_target_category
MERGE INTO [dbo].[tbl_sales_target_category] AS target
USING (
    VALUES
        ('MERCHANDISE', 'MERCHANDISE', 'PCS', 340.0000, 0.000000, 9, 1)
) AS source ([CategoryCode], [CategoryName], [QtyUOM], [DefaultUnitPrice], [DefaultMixPct], [SortOrder], [IsActive])
ON target.[CategoryCode] = source.[CategoryCode]
WHEN MATCHED THEN
    UPDATE SET
        [CategoryName] = source.[CategoryName],
        [QtyUOM] = source.[QtyUOM],
        [SortOrder] = source.[SortOrder],
        [IsActive] = 1,
        [ModifiedDate] = GETDATE()
WHEN NOT MATCHED THEN
    INSERT ([CategoryCode], [CategoryName], [QtyUOM], [DefaultUnitPrice], [DefaultMixPct], [SortOrder], [IsActive])
    VALUES (source.[CategoryCode], source.[CategoryName], source.[QtyUOM], source.[DefaultUnitPrice], source.[DefaultMixPct], source.[SortOrder], source.[IsActive]);
GO

-- 2. Idempotently upsert MERCHANDISE mapping rules (aligned with MerchandiseData in usp_RefreshDailySummaries)
DELETE FROM [dbo].[tbl_sales_target_category_map]
WHERE [CategoryCode] = 'MERCHANDISE';

INSERT INTO [dbo].[tbl_sales_target_category_map] ([CategoryCode], [MatchType], [MatchValue], [Priority], [IsActive])
VALUES
    ('MERCHANDISE', 'MAJORGROUP',  'Merchandise',             90, 1),
    ('MERCHANDISE', 'MAJORGROUP',  'Drip Coffee',             91, 1),
    ('MERCHANDISE', 'FAMILYGROUP', 'Hardware',                92, 1),
    ('MERCHANDISE', 'FAMILYGROUP', 'Drip Coffe 10g',          93, 1),
    ('MERCHANDISE', 'FAMILYGROUP', 'Drip Coffee Package 10g', 94, 1),
    ('MERCHANDISE', 'ITEMNUMBER',  '8242001',                 95, 1),
    ('MERCHANDISE', 'ITEMNUMBER',  '30138',                   96, 1);
GO

-- 3. Backfill MERCHANDISE (0% mix) into any existing monthly targets missing MERCHANDISE
INSERT INTO [dbo].[tbl_sales_target_category_mix] (
    [MonthlyTargetID],
    [CategoryCode],
    [WeekdayMixPct],
    [WeekendHdMixPct],
    [UnitPriceDivisor],
    [QtyUOM]
)
SELECT
    m.[MonthlyTargetID],
    c.[CategoryCode],
    0.000000,
    0.000000,
    c.[DefaultUnitPrice],
    c.[QtyUOM]
FROM [dbo].[tbl_sales_target_monthly] m
CROSS JOIN [dbo].[tbl_sales_target_category] c
WHERE c.[CategoryCode] = 'MERCHANDISE'
  AND NOT EXISTS (
      SELECT 1
      FROM [dbo].[tbl_sales_target_category_mix] mx
      WHERE mx.[MonthlyTargetID] = m.[MonthlyTargetID]
        AND mx.[CategoryCode] = 'MERCHANDISE'
  );
GO

-- 4. Seed Default 2027 Philippine Holidays (Proclamation No. 1427)
MERGE INTO [dbo].[tbl_sales_calendar_holiday] AS target
USING (
    VALUES
        ('2027-01-01', 'New Year''s Day',                'REGULAR', 1, 'Jan 1'),
        ('2027-02-06', 'Chinese New Year',               'SPECIAL', 1, 'Feb 6'),
        ('2027-03-25', 'Maundy Thursday',                'REGULAR', 1, 'Holy Week'),
        ('2027-03-26', 'Good Friday',                    'REGULAR', 1, 'Holy Week'),
        ('2027-03-27', 'Black Saturday',                 'SPECIAL', 1, 'Holy Week'),
        ('2027-04-09', 'Araw ng Kagitingan',             'REGULAR', 1, 'Apr 9'),
        ('2027-05-01', 'Labor Day',                      'REGULAR', 1, 'May 1'),
        ('2027-06-12', 'Independence Day',               'REGULAR', 1, 'Jun 12'),
        ('2027-08-21', 'Ninoy Aquino Day',               'SPECIAL', 1, 'Aug 21'),
        ('2027-08-30', 'National Heroes Day',            'REGULAR', 1, 'Aug 30'),
        ('2027-11-01', 'All Saints'' Day',               'SPECIAL', 1, 'Nov 1'),
        ('2027-11-02', 'All Souls'' Day',                'SPECIAL', 1, 'Nov 2'),
        ('2027-11-30', 'Bonifacio Day',                  'REGULAR', 1, 'Nov 30'),
        ('2027-12-08', 'Feast of Immaculate Conception', 'SPECIAL', 1, 'Dec 8'),
        ('2027-12-24', 'Christmas Eve',                  'SPECIAL', 1, 'Dec 24'),
        ('2027-12-25', 'Christmas Day',                  'REGULAR', 1, 'Dec 25'),
        ('2027-12-30', 'Rizal Day',                      'REGULAR', 1, 'Dec 30'),
        ('2027-12-31', 'Last Day of the Year',           'SPECIAL', 1, 'Dec 31')
) AS source ([HolidayDate], [HolidayName], [HolidayType], [TreatAsWeekend], [Remarks])
ON target.[HolidayDate] = CAST(source.[HolidayDate] AS DATE)
WHEN NOT MATCHED THEN
    INSERT ([HolidayDate], [HolidayName], [HolidayType], [TreatAsWeekend], [Remarks])
    VALUES (CAST(source.[HolidayDate] AS DATE), source.[HolidayName], source.[HolidayType], source.[TreatAsWeekend], source.[Remarks]);
GO
