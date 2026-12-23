USE [OracleDB]
GO
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO

/* =========================================================================
   Migration 013: Private Per-User Category % Mix Templates
   Description:
     Allows each Area Manager (and full-access user) to create, edit, delete,
     and choose from multiple named Category % Mix templates (Weekday &
     Weekend/HD % per category, using global Unit Price Divisors).
     Templates are strictly scoped per owner (OwnerLocationID).
   ========================================================================= */

IF OBJECT_ID('dbo.tbl_sales_target_mix_template', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[tbl_sales_target_mix_template](
        [TemplateID]      [int] IDENTITY(1,1) NOT NULL,
        [OwnerLocationID] [int] NOT NULL,
        [OwnerUsername]   [varchar](100) NOT NULL,
        [TemplateName]    [varchar](100) NOT NULL,
        [CreatedDate]     [datetime2](7) NOT NULL CONSTRAINT [DF_st_mixtpl_CreatedDate] DEFAULT (GETDATE()),
        [ModifiedDate]    [datetime2](7) NOT NULL CONSTRAINT [DF_st_mixtpl_ModifiedDate] DEFAULT (GETDATE()),
        CONSTRAINT [PK_tbl_sales_target_mix_template] PRIMARY KEY CLUSTERED ([TemplateID] ASC),
        CONSTRAINT [UQ_tbl_sales_target_mix_template_OwnerName] UNIQUE NONCLUSTERED ([OwnerLocationID] ASC, [TemplateName] ASC)
    );

    CREATE NONCLUSTERED INDEX [IX_tbl_sales_target_mix_template_Owner]
        ON [dbo].[tbl_sales_target_mix_template] ([OwnerLocationID] ASC)
        INCLUDE ([TemplateName], [OwnerUsername], [ModifiedDate]);
END
GO

IF OBJECT_ID('dbo.tbl_sales_target_mix_template_item', 'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[tbl_sales_target_mix_template_item](
        [TemplateItemID]  [int] IDENTITY(1,1) NOT NULL,
        [TemplateID]      [int] NOT NULL,
        [CategoryCode]     [varchar](30) NOT NULL,
        [WeekdayMixPct]    [decimal](9, 6) NOT NULL CONSTRAINT [DF_st_mixtpli_WeekdayMixPct] DEFAULT ((0)),
        [WeekendHdMixPct]  [decimal](9, 6) NOT NULL CONSTRAINT [DF_st_mixtpli_WeekendHdMixPct] DEFAULT ((0)),
        [UnitPriceDivisor] [decimal](18, 4) NULL,
        CONSTRAINT [PK_tbl_sales_target_mix_template_item] PRIMARY KEY CLUSTERED ([TemplateItemID] ASC),
        CONSTRAINT [UQ_tbl_sales_target_mix_template_item] UNIQUE NONCLUSTERED ([TemplateID] ASC, [CategoryCode] ASC),
        CONSTRAINT [FK_st_mixtpli_Template] FOREIGN KEY ([TemplateID])
            REFERENCES [dbo].[tbl_sales_target_mix_template] ([TemplateID]) ON DELETE CASCADE,
        CONSTRAINT [FK_st_mixtpli_Category] FOREIGN KEY ([CategoryCode])
            REFERENCES [dbo].[tbl_sales_target_category] ([CategoryCode])
    );

    CREATE NONCLUSTERED INDEX [IX_tbl_sales_target_mix_template_item_Template]
        ON [dbo].[tbl_sales_target_mix_template_item] ([TemplateID] ASC)
        INCLUDE ([CategoryCode], [WeekdayMixPct], [WeekendHdMixPct]);
END
GO
