import path from 'node:path';
import cors from 'cors';
import express, { type Request } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { checkPostgresHealth, getStoreMode, readDb, UPLOADS_DIR } from './db/store.js';
import { getSupabaseStatus } from './lib/supabase.js';
import { adminRouter } from './routes/adminRoutes.js';
import { publicRouter } from './routes/publicRoutes.js';
import { webhookRouter } from './routes/webhookRoutes.js';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = Array.from(
    new Set([
      ...env.frontendUrl
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean),
      'https://shcementworks.vercel.app',
      'http://localhost:5173',
      'http://localhost:4173',
    ])
  );

  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );

  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Ensure DB & upload directories are initialized on startup
  readDb();

  // Serve uploaded product images, project photos, brochures & generated Invoice PDFs
  app.use('/uploads', express.static(UPLOADS_DIR));

  app.get('/api/health', async (_req, res) => {
    const pgConnected = await checkPostgresHealth();
    res.json({
      status: 'ok',
      service: 'Sri Hrish Cement Works CRM API',
      storeMode: getStoreMode(),
      postgresConnected: pgConnected,
      supabase: getSupabaseStatus(),
      razorpayDemoMode: env.razorpayDemoMode,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/public', publicRouter);
  app.use('/api/webhooks', webhookRouter);
  app.use('/api/admin', adminRouter);

  // Serve static public images when tested standalone
  app.use('/images', express.static(path.resolve(process.cwd(), '../public/images')));

  return app;
}
