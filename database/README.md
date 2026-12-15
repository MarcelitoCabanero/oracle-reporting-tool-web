# Database scripts

Keep schema changes and stored-procedure changes in numbered, reviewed SQL files (for example `001_add_reporting_indexes.sql`). Do not store production credentials, transaction exports, or unredacted sensitive data here.

Existing SQL Server reporting behavior is the source of truth. Do not alter the current BOM procedure until multi-level calculations are validated.

## Sales Target Module Scripts

Execute in order against `OracleDB`:
1. `002_create_sales_target_schema.sql` — Creates the Sales Target tables (`dbo.tbl_sales_target_category`, `dbo.tbl_sales_target_category_map`, `dbo.tbl_sales_calendar_holiday`, `dbo.tbl_sales_target_header`, `dbo.tbl_sales_target_monthly`, `dbo.tbl_sales_target_category_mix`) and computed view `dbo.vw_sales_target_detailed`.
2. `003_usp_SuggestSalesTarget.sql` — Creates `dbo.usp_SuggestSalesTarget` for quarterly target suggestions based on Same Quarter Last Year (YoY trend) and Basis Month ADS, plus historical Weekday vs. Weekend/HD split % and Category Mix %.
3. `004_usp_GetSalesTargetAnalytics.sql` — Creates `dbo.usp_GetSalesTargetAnalytics` for Target vs. Actual (Sales PHP & Qty PCS/BOXES), Weekday vs. Weekend/HD, Customer Count / Average Check, and YoY growth analytics.

## Deposit Monitoring Approval & Backtracking Scripts

4. `005_deposit_monitoring_approvals_threads.sql` — Adds Area Manager approval, deduction backtracking, and delete request columns to `dbo.dts_depo`, and creates `dbo.dts_depo_threads` and `dbo.dts_depo_attachments`.


## Menu Item Daily & Hourly Aggregates

5. `007_menu_item_aggregates.sql` — Creates (or upgrades in-place) `dbo.agg_daily_menuitem` (daily store/item/`sales_type` [RevenueCenter]/`ordertypename` grain, including filtered index for `FOC WASTE` Marketing FOC queries) and `dbo.agg_hourly_menuitem` (hourly `0..23` grain derived from `TRANSDATETIME`), plus single-pass loader `dbo.usp_Load_agg_daily_menuitem` and chunked backfill helper `dbo.usp_Backfill_agg_daily_menuitem`.
   - One-time backfill example: `EXEC dbo.usp_Backfill_agg_daily_menuitem '2025-01-01', '2026-12-03', 7;`
   - Nightly job: `EXEC dbo.usp_Load_agg_daily_menuitem @ThreeDaysAgo, @Yesterday;`

## Store Announcements

6. `008_create_dts_announcements.sql` — Idempotent creation script for `dbo.dts_announcements` and lookup index `IX_dts_announcements_active_location_created` supporting global (`location_name IS NULL`) and store-targeted announcements.

## Promotion Shared / Generic SKU Tags

7. `009_create_promo_sku_tags.sql` — Creates `dbo.tbl_promo_sku_tags` for flagging generic POS promo item numbers (e.g., `9711078`, `9711079`, `9811107`) reused across multiple campaigns, with searchable `CampaignAliases` and guidance `Notes` managed under Administration -> Promo SKU Tags.

## Manpower Budget (Shared Web & Desktop Schema)

8. `010_create_manpower_budget_schema.sql` — Idempotent creation and baseline seed script for the Manpower Budget tables (`dbo.manpower_positions`, `dbo.manpower_wage_tiers`, `dbo.manpower_rate_versions`, `dbo.manpower_rate_lines`, `dbo.manpower_store_config`, `dbo.manpower_store_rate_overrides`, `dbo.manpower_plantilla`, `dbo.manpower_daily_budget`, `dbo.manpower_daily_remarks`, `dbo.manpower_month_locks`) and shared stored procedures (`dbo.usp_GetManpowerEffectiveRates`, `dbo.usp_GetManpowerDailyBudget`, `dbo.usp_SaveManpowerDailyMonth`, `dbo.usp_GetManpowerOverview`) used by both `oracle-reporting-tool-web` and `oracle-reporting-tool-desktop`. Reads actual POS Net Sales strictly from `dbo.agg_daily_revenuecenter`.
