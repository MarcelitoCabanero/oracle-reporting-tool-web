USE [OracleDB]
GO
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO

/* =========================================================================
   Migration 014: Add UnitPriceDivisor to Private Category % Mix Templates
   Description:
     Allows each private Category % Mix template to store custom Unit Price
     divisors per category alongside Weekday & Weekend/HD mix percentages.
   ========================================================================= */

IF COL_LENGTH('dbo.tbl_sales_target_mix_template_item', 'UnitPriceDivisor') IS NULL
BEGIN
    ALTER TABLE [dbo].[tbl_sales_target_mix_template_item]
        ADD [UnitPriceDivisor] [decimal](18, 4) NULL;
END
GO

-- Backfill existing template items with current default unit price where NULL
UPDATE i
SET i.[UnitPriceDivisor] = c.[DefaultUnitPrice]
FROM [dbo].[tbl_sales_target_mix_template_item] i
INNER JOIN [dbo].[tbl_sales_target_category] c
    ON c.[CategoryCode] = i.[CategoryCode]
WHERE i.[UnitPriceDivisor] IS NULL;
GO
