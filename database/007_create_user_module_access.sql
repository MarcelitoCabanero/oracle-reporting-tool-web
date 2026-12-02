USE [OracleDB]
GO
/*
  Per-user flexible module access control for Oracle Reporting Tool Web.
  - Admin accounts (access = 'admin') always retain access to all modules + User Maintenance.
  - Non-admin users with NO rows in dbo.user_module_access default to all active modules allowed.
  - Once an admin saves custom checkboxes for a user, explicit rows (is_allowed = 1/0) are stored
    for every active module key so permissions are deterministic and support 0-module restrictions.
*/
IF OBJECT_ID(N'dbo.user_module_access', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[user_module_access] (
        [location_id] [int] NOT NULL,
        [module_key] [varchar](40) NOT NULL,
        [is_allowed] [bit] NOT NULL CONSTRAINT [DF_user_module_access_is_allowed] DEFAULT ((1)),
        [updated_by] [varchar](50) NULL,
        [updated_at] [datetime2](7) NOT NULL CONSTRAINT [DF_user_module_access_updated_at] DEFAULT (SYSDATETIME()),
        CONSTRAINT [PK_user_module_access] PRIMARY KEY CLUSTERED (
            [location_id] ASC,
            [module_key] ASC
        )
    );
END
GO
