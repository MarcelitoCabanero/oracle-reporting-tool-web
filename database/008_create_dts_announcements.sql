USE [OracleDB];
GO

SET ANSI_NULLS ON;
GO
SET QUOTED_IDENTIFIER ON;
GO

/* ============================================================================
   008_create_dts_announcements.sql
   Idempotent schema and lookup index for dbo.dts_announcements.
   - location_name IS NULL = All Stores (global broadcast)
   - location_name = <LOCATIONNAME> = targeted store announcement
   ============================================================================ */

IF OBJECT_ID('dbo.dts_announcements', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.dts_announcements (
    announcement_id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    title NVARCHAR(200) NOT NULL,
    message NVARCHAR(MAX) NOT NULL,
    category VARCHAR(40) NOT NULL CONSTRAINT DF_dts_announcements_category DEFAULT ('Announcement'),
    version_tag VARCHAR(30) NULL,
    is_pinned BIT NOT NULL CONSTRAINT DF_dts_announcements_is_pinned DEFAULT (0),
    is_active BIT NOT NULL CONSTRAINT DF_dts_announcements_is_active DEFAULT (1),
    location_name VARCHAR(50) NULL,
    author_name VARCHAR(100) NOT NULL CONSTRAINT DF_dts_announcements_author DEFAULT ('HQ'),
    author_role VARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL CONSTRAINT DF_dts_announcements_created_at DEFAULT (SYSDATETIME()),
    updated_at DATETIME2 NULL
  );
END;
GO

IF OBJECT_ID('dbo.dts_announcements', 'U') IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
     FROM sys.indexes
     WHERE object_id = OBJECT_ID('dbo.dts_announcements')
       AND name = 'IX_dts_announcements_active_location_created'
   )
BEGIN
  CREATE NONCLUSTERED INDEX IX_dts_announcements_active_location_created
    ON dbo.dts_announcements (is_active DESC, location_name ASC, is_pinned DESC, created_at DESC);
END;
GO
