import { Router } from 'express';
import { getPool, sql } from '../../database/db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import {
  allowedStoresSql,
  enforceStoreScope,
  isAllToken,
  listScopedStoresHandler,
} from '../auth/storeScope.js';

export const menuItemRouter = Router();

// Protect all Menu Item endpoints with requireAuth
menuItemRouter.use(requireAuth);
menuItemRouter.use(enforceStoreScope);

function formatDateOnly(value: unknown): string {
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(value ?? '');
  return str.includes('T') ? (str.split('T')[0] ?? str) : str;
}

const STANDARD_SALES_TYPE_ORDER = ['NORMAL', 'DEL-FP', 'DEL-GRB', 'FOC'];

function sortSalesTypes(types: string[]): string[] {
  return [...types].sort((a, b) => {
    const upperA = a.toUpperCase();
    const upperB = b.toUpperCase();
    const idxA = STANDARD_SALES_TYPE_ORDER.indexOf(upperA);
    const idxB = STANDARD_SALES_TYPE_ORDER.indexOf(upperB);

    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });
}

interface DtsDetailsGroupColMeta {
  majorCol: string | null;
  familyCol: string | null;
}

let cachedGroupColMeta: DtsDetailsGroupColMeta | null = null;

async function resolveDtsDetailsGroupColumns(pool: sql.ConnectionPool): Promise<DtsDetailsGroupColMeta> {
  if (cachedGroupColMeta) {
    return cachedGroupColMeta;
  }

  try {
    const colRes = await pool.request().query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo'
        AND TABLE_NAME = 'dts_details'
    `);

    const cols = new Map<string, string>();
    for (const row of colRes.recordset) {
      const name = String(row.COLUMN_NAME ?? '');
      cols.set(name.toUpperCase(), name);
    }

    const majorCol =
      cols.get('MAJORGROUP') ??
      cols.get('MAJORGROUPNAME') ??
      cols.get('MAJOR_GROUP') ??
      null;

    const familyCol =
      cols.get('FAMILYGROUP') ??
      cols.get('FAMILYGROUPNAME') ??
      cols.get('FAMILY_GROUP') ??
      null;

    cachedGroupColMeta = { majorCol, familyCol };
    return cachedGroupColMeta;
  } catch {
    return { majorCol: 'MAJORGROUP', familyCol: 'FAMILYGROUP' };
  }
}

/**
 * GET /api/reports/menu-item/stores
 * Returns all active physical store locations (IsActive = 1 AND access = 'Store')
 */
menuItemRouter.get('/stores', listScopedStoresHandler);

/**
 * POST /api/reports/menu-item/by-sales-type
 * Queries dbo.dts_details for Menu Item by Sales Type (REVENUECENTERNAME)
 */
menuItemRouter.post('/by-sales-type', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
    return;
  }

  if (!dateFrom || !dateTo) {
    res.status(400).json({ error: 'Date From and Date To are required.' });
    return;
  }

  if (String(dateTo) < String(dateFrom)) {
    res.status(400).json({ error: 'Date To cannot be earlier than Date From.' });
    return;
  }

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);

  try {
    const pool = await getPool();
    const request = pool
      .request()
      .input('locationName', sql.VarChar(100), trimmedLocation)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);

    const locationWhereClause = isAllStores
      ? allowedStoresSql(request, req.allowedStoreNames, 'locationname')
      : 'AND locationname = @locationName';

    const locationSelectExpr = isAllStores ? `'ALL' AS Locationname` : 'Locationname';
    const locationGroupByExpr = isAllStores ? '' : 'Locationname,';

    const result = await request.query(`
        SELECT 
          ${locationSelectExpr},
          ITEMNUMBER,
          ITEMNAME,
          SUM(LINECOUNT) AS qty,
          SUM(LINETOTAL) AS AmtTotal,
          ROUND(
            SUM(
              CASE
                WHEN TRANSACTIONTYPE = 'Item Sale'
                  THEN (
                    ISNULL(LessVAT, 0) +
                    ISNULL(LessSC, 0) +
                    ISNULL(LessPWD, 0) +
                    ISNULL(lessEMP, 0) +
                    ISNULL(lessNationalAth, 0)
                  )
                ELSE 0
              END
            ),
            2
          ) AS itemDiscount, 
          SUM(netsales) AS netsales,
          REVENUECENTERNAME AS SalesType
        FROM dbo.dts_details
        WHERE businessdate BETWEEN @dateFrom AND @dateTo
          AND TRANSACTIONTYPE = 'Item Sale'
          AND ITEMNUMBER NOT IN (9801, 9802, 9803)
          ${locationWhereClause}
        GROUP BY
          ${locationGroupByExpr}
          ITEMNUMBER,
          ITEMNAME,
          REVENUECENTERNAME
        ORDER BY
          ITEMNUMBER ASC,
          REVENUECENTERNAME ASC
      `);

    const salesTypeSet = new Set<string>();
    const rows = result.recordset.map((row) => {
      const rawSalesType = String(row.SalesType ?? '').trim();
      const salesType = rawSalesType || 'UNSPECIFIED';
      salesTypeSet.add(salesType);

      return {
        locationName: isAllStores ? 'ALL' : String(row.Locationname ?? trimmedLocation),
        itemNumber: String(row.ITEMNUMBER ?? ''),
        itemName: String(row.ITEMNAME ?? ''),
        qty: Number(row.qty ?? 0),
        grossAmount: Number(row.AmtTotal ?? 0),
        itemDiscount: Number(row.itemDiscount ?? 0),
        netSales: Number(row.netsales ?? 0),
        salesType,
      };
    });

    const salesTypes = sortSalesTypes(Array.from(salesTypeSet));

    const totals = rows.reduce(
      (acc, r) => {
        acc.qty += r.qty;
        acc.grossAmount += r.grossAmount;
        acc.itemDiscount += r.itemDiscount;
        acc.netSales += r.netSales;
        return acc;
      },
      { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 }
    );

    res.json({
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom,
        dateTo,
      },
      salesTypes,
      rows,
      totals,
    });
  } catch (error) {
    console.error('Error fetching Menu Item by Sales Type:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item by Sales Type: ${(error as Error).message}`,
    });
  }
});

/**
 * POST /api/reports/menu-item/summary
 * Queries dbo.dts_details for Menu Item Summary + Daily Sales Trend (+ Per-Store Trend when ALL stores selected)
 */
menuItemRouter.post('/summary', async (req: AuthenticatedRequest, res) => {
  const { locationName, dateFrom, dateTo } = req.body ?? {};

  if (!locationName || typeof locationName !== 'string' || !locationName.trim()) {
    res.status(400).json({ error: 'Store / Location name is required.' });
    return;
  }

  if (!dateFrom || !dateTo) {
    res.status(400).json({ error: 'Date From and Date To are required.' });
    return;
  }

  if (String(dateTo) < String(dateFrom)) {
    res.status(400).json({ error: 'Date To cannot be earlier than Date From.' });
    return;
  }

  const trimmedLocation = locationName.trim();
  const isAllStores = isAllToken(trimmedLocation);

  try {
    const pool = await getPool();
    const groupMeta = await resolveDtsDetailsGroupColumns(pool);

    const hasDirectMajor = Boolean(groupMeta.majorCol);
    const hasDirectFamily = Boolean(groupMeta.familyCol);
    const needsObjectJoin = !hasDirectMajor || !hasDirectFamily;

    const majorSelectExpr = hasDirectMajor
      ? `d.[${groupMeta.majorCol}]`
      : `o.majorgroup`;
    const familySelectExpr = hasDirectFamily
      ? `d.[${groupMeta.familyCol}]`
      : `o.familygroup`;

    const joinClause = needsObjectJoin
      ? `LEFT JOIN dbo.dts_object o ON CAST(d.ITEMNUMBER AS VARCHAR(50)) = CAST(o.itemnumber AS VARCHAR(50))`
      : '';

    const summaryRequest = pool
      .request()
      .input('locationName', sql.VarChar(100), trimmedLocation)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);

    const trendRequest = pool
      .request()
      .input('locationName', sql.VarChar(100), trimmedLocation)
      .input('dateFrom', sql.Date, dateFrom)
      .input('dateTo', sql.Date, dateTo);

    const summaryLocationWhere = isAllStores
      ? allowedStoresSql(summaryRequest, req.allowedStoreNames, 'd.locationname')
      : 'AND d.locationname = @locationName';

    const trendLocationWhere = isAllStores
      ? allowedStoresSql(trendRequest, req.allowedStoreNames, 'locationname')
      : 'AND locationname = @locationName';

    const summaryLocationSelect = isAllStores ? `'ALL' AS Locationname` : 'd.Locationname';
    const summaryLocationGroupBy = isAllStores ? '' : 'd.Locationname,';

    const storeTrendPromise = isAllStores
      ? (() => {
          const storeTrendRequest = pool
            .request()
            .input('dateFrom', sql.Date, dateFrom)
            .input('dateTo', sql.Date, dateTo);
          const storeTrendWhere = allowedStoresSql(
            storeTrendRequest,
            req.allowedStoreNames,
            'locationname'
          );
          return storeTrendRequest.query(`
            SELECT
              locationname AS Locationname,
              COUNT(DISTINCT businessdate) AS activeDays,
              SUM(LINECOUNT) AS qty,
              SUM(LINETOTAL) AS AmtTotal,
              ROUND(
                SUM(
                  CASE
                    WHEN TRANSACTIONTYPE = 'Item Sale'
                      THEN (
                        ISNULL(LessVAT, 0) +
                        ISNULL(LessSC, 0) +
                        ISNULL(LessPWD, 0) +
                        ISNULL(lessEMP, 0) +
                        ISNULL(lessNationalAth, 0)
                      )
                    ELSE 0
                  END
                ),
                2
              ) AS itemDiscount,
              SUM(netsales) AS netsales
            FROM dbo.dts_details
            WHERE businessdate BETWEEN @dateFrom AND @dateTo
              AND TRANSACTIONTYPE = 'Item Sale'
              AND ITEMNUMBER NOT IN (9801, 9802, 9803)
              ${storeTrendWhere}
            GROUP BY locationname
            ORDER BY SUM(netsales) DESC, locationname ASC
          `);
        })()
      : Promise.resolve(null);

    const [summaryRes, trendRes, storeTrendRes] = await Promise.all([
      summaryRequest.query(`
        SELECT
          ${summaryLocationSelect},
          d.ITEMNUMBER,
          d.ITEMNAME,
          ${majorSelectExpr} AS MajorGroup,
          ${familySelectExpr} AS FamilyGroup,
          SUM(d.LINECOUNT) AS qty,
          SUM(d.LINETOTAL) AS AmtTotal,
          ROUND(
            SUM(
              CASE
                WHEN d.TRANSACTIONTYPE = 'Item Sale'
                  THEN (
                    ISNULL(d.LessVAT, 0) +
                    ISNULL(d.LessSC, 0) +
                    ISNULL(d.LessPWD, 0) +
                    ISNULL(d.lessEMP, 0) +
                    ISNULL(d.lessNationalAth, 0)
                  )
                ELSE 0
              END
            ),
            2
          ) AS itemDiscount,
          SUM(d.netsales) AS netsales
        FROM dbo.dts_details d
        ${joinClause}
        WHERE d.businessdate BETWEEN @dateFrom AND @dateTo
          AND d.TRANSACTIONTYPE = 'Item Sale'
          AND d.ITEMNUMBER NOT IN (9801, 9802, 9803)
          ${summaryLocationWhere}
        GROUP BY
          ${summaryLocationGroupBy}
          d.ITEMNUMBER,
          d.ITEMNAME,
          ${majorSelectExpr},
          ${familySelectExpr}
        ORDER BY
          d.ITEMNUMBER ASC
      `),
      trendRequest.query(`
        SELECT
          businessdate,
          SUM(LINECOUNT) AS qty,
          SUM(LINETOTAL) AS AmtTotal,
          ROUND(
            SUM(
              CASE
                WHEN TRANSACTIONTYPE = 'Item Sale'
                  THEN (
                    ISNULL(LessVAT, 0) +
                    ISNULL(LessSC, 0) +
                    ISNULL(LessPWD, 0) +
                    ISNULL(lessEMP, 0) +
                    ISNULL(lessNationalAth, 0)
                  )
                ELSE 0
              END
            ),
            2
          ) AS itemDiscount,
          SUM(netsales) AS netsales
        FROM dbo.dts_details
        WHERE businessdate BETWEEN @dateFrom AND @dateTo
          AND TRANSACTIONTYPE = 'Item Sale'
          AND ITEMNUMBER NOT IN (9801, 9802, 9803)
          ${trendLocationWhere}
        GROUP BY businessdate
        ORDER BY businessdate ASC
      `),
      storeTrendPromise,
    ]);

    const majorGroupSet = new Set<string>();
    const familyGroupSet = new Set<string>();

    const rows = summaryRes.recordset.map((row) => {
      const majorGroup = String(row.MajorGroup ?? '').trim() || 'Uncategorized';
      const familyGroup = String(row.FamilyGroup ?? '').trim() || 'Uncategorized';
      majorGroupSet.add(majorGroup);
      familyGroupSet.add(familyGroup);

      return {
        locationName: isAllStores ? 'ALL' : String(row.Locationname ?? trimmedLocation),
        itemNumber: String(row.ITEMNUMBER ?? ''),
        itemName: String(row.ITEMNAME ?? ''),
        majorGroup,
        familyGroup,
        qty: Number(row.qty ?? 0),
        grossAmount: Number(row.AmtTotal ?? 0),
        itemDiscount: Number(row.itemDiscount ?? 0),
        netSales: Number(row.netsales ?? 0),
      };
    });

    const dailyTrend = trendRes.recordset.map((row) => ({
      businessDate: formatDateOnly(row.businessdate),
      qty: Number(row.qty ?? 0),
      grossAmount: Number(row.AmtTotal ?? 0),
      itemDiscount: Number(row.itemDiscount ?? 0),
      netSales: Number(row.netsales ?? 0),
    }));

    const storeTrend = (storeTrendRes?.recordset ?? []).map((row) => ({
      locationName: String(row.Locationname ?? '').trim(),
      activeDays: Number(row.activeDays ?? 0),
      qty: Number(row.qty ?? 0),
      grossAmount: Number(row.AmtTotal ?? 0),
      itemDiscount: Number(row.itemDiscount ?? 0),
      netSales: Number(row.netsales ?? 0),
    }));

    const majorGroups = Array.from(majorGroupSet).sort((a, b) => a.localeCompare(b));
    const familyGroups = Array.from(familyGroupSet).sort((a, b) => a.localeCompare(b));

    const totals = rows.reduce(
      (acc, r) => {
        acc.qty += r.qty;
        acc.grossAmount += r.grossAmount;
        acc.itemDiscount += r.itemDiscount;
        acc.netSales += r.netSales;
        return acc;
      },
      { qty: 0, grossAmount: 0, itemDiscount: 0, netSales: 0 }
    );

    res.json({
      filters: {
        locationName: isAllStores ? 'ALL' : trimmedLocation,
        dateFrom,
        dateTo,
      },
      majorGroups,
      familyGroups,
      rows,
      dailyTrend,
      storeTrend,
      totals,
    });
  } catch (error) {
    console.error('Error fetching Menu Item Summary:', error);
    res.status(500).json({
      error: `Failed to retrieve Menu Item Summary: ${(error as Error).message}`,
    });
  }
});
