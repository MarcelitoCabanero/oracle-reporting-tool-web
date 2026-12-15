import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './config/env.js';
import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { requireAuth } from './modules/auth/auth.middleware.js';
import { requireModuleAccess } from './modules/auth/moduleAccess.js';
import { bomRouter } from './modules/bom/bom.routes.js';
import { rofRouter } from './modules/rof/rof.routes.js';
import { depositRouter } from './modules/deposit/deposit.routes.js';
import { menuItemRouter } from './modules/menuitem/menuitem.routes.js';
import { systemSalesRouter } from './modules/systemsales/systemsales.routes.js';
import { promotionsRouter } from './modules/promotions/promotions.routes.js';
import { salesTargetRouter } from './modules/salestarget/salestarget.routes.js';
import { financeInsightRouter } from './modules/financeinsight/financeinsight.routes.js';
import { announcementsRouter } from './modules/announcements/announcements.routes.js';
import { manpowerBudgetRouter } from './modules/manpowerbudget/manpowerBudget.routes.js';
import { viberSalesRouter } from './modules/vibersales/viberSales.routes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(
  cors({
    origin:
      env.nodeEnv === 'production' || env.clientOrigin === '*'
        ? true
        : env.clientOrigin,
  })
);
app.use(express.json({ limit: '15mb' }));

app.get('/api', (_request, response) => {
  response.json({ name: 'Oracle Reporting Tool API', version: '0.1.0' });
});

app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api/reports/bom', requireAuth, requireModuleAccess('bom'), bomRouter);
app.use('/api/reports/rof', requireAuth, requireModuleAccess('rof'), rofRouter);
app.use('/api/reports/deposit', requireAuth, requireModuleAccess('deposit'), depositRouter);
app.use('/api/reports/menu-item', requireAuth, requireModuleAccess('menu-item'), menuItemRouter);
app.use('/api/reports/system-sales', requireAuth, requireModuleAccess('system-sales'), systemSalesRouter);
app.use('/api/reports/promotions', requireAuth, requireModuleAccess('promotions'), promotionsRouter);
app.use('/api/reports/sales-target', requireAuth, requireModuleAccess('sales-target'), salesTargetRouter);
app.use('/api/reports/finance-insight', requireAuth, requireModuleAccess('finance-insight'), financeInsightRouter);
app.use('/api/reports/manpower-budget', requireAuth, requireModuleAccess('manpower-budget'), manpowerBudgetRouter);
app.use('/api/reports/viber-sales', requireAuth, requireModuleAccess('viber-sales'), viberSalesRouter);

// Serve built frontend static assets in production / Docker
const clientDistCandidates = [
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(process.cwd(), 'client/dist'),
  path.resolve(process.cwd(), '../client/dist'),
];

const clientDistPath = clientDistCandidates.find((candidate) =>
  fs.existsSync(path.join(candidate, 'index.html'))
);

if (clientDistPath) {
  app.use(express.static(clientDistPath));

  app.get(/^(?!\/api(?:\/|$)).*/, (_request, response) => {
    response.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

app.use((_request, response) => {
  response.status(404).json({ error: 'Not found' });
});
