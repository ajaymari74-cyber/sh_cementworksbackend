import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { env } from '../config/env.js';
import type { DatabaseSchema } from '../types/domain.js';
import { buildInitialSeed } from './seedData.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const TEST_DB_FILE = path.join(DATA_DIR, 'db.test.json');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
export const INVOICES_DIR = path.join(UPLOADS_DIR, 'invoices');

let pgPool: Pool | null = null;
let pgReady = false;
let testIsolation = false;

if (env.databaseUrl) {
  pgPool = new Pool({
    connectionString: env.databaseUrl,
    ssl: env.databaseUrl.includes('localhost') ? false : { rejectUnauthorized: false },
  });
}

function ensureDirectories() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(INVOICES_DIR)) fs.mkdirSync(INVOICES_DIR, { recursive: true });
}

function hydrateSchema(parsed: Partial<DatabaseSchema>): DatabaseSchema {
  const base = buildInitialSeed();
  const hydratedProducts = (parsed.products || base.products).map((p) => ({
    ...p,
    factoryMakingPrice: p.factoryMakingPrice ?? 35,
  }));
  return {
    ...base,
    ...parsed,
    products: hydratedProducts,
    siteAssets: parsed.siteAssets?.length ? parsed.siteAssets : base.siteAssets,
    crmProjects: parsed.crmProjects || [],
    employeeWorkLogs: (parsed.employeeWorkLogs || []).map((w) => ({
      ...w,
      workType: w.workType || 'FIELD',
      dailySalaryEarned: w.dailySalaryEarned ?? 0,
    })),
    employeeSalaryPayments: parsed.employeeSalaryPayments || [],
    deletedRecords: parsed.deletedRecords || [],
    counters: parsed.counters || base.counters,
  };
}

let memoryCache: DatabaseSchema | null = null;

export function getStoreMode(): 'supabase-postgres' | 'json-local' {
  return pgPool && pgReady ? 'supabase-postgres' : 'json-local';
}

export async function initDatabaseStore(): Promise<void> {
  ensureDirectories();
  if (!pgPool) {
    readDb();
    return;
  }

  try {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS crm_live_state (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const result = await pgPool.query<{ payload: Partial<DatabaseSchema> }>(
      `SELECT payload FROM crm_live_state WHERE id = 'primary' LIMIT 1`
    );
    if (result.rows.length > 0 && result.rows[0]?.payload) {
      memoryCache = hydrateSchema(result.rows[0].payload);
      fs.writeFileSync(DB_FILE, JSON.stringify(memoryCache, null, 2), 'utf8');
    } else {
      const seed = readDb();
      await pgPool.query(
        `INSERT INTO crm_live_state (id, payload, updated_at) VALUES ('primary', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        [JSON.stringify(seed)]
      );
    }
    pgReady = true;
    console.log('Connected to live PostgreSQL (Supabase) store.');
  } catch (err) {
    console.warn('PostgreSQL unavailable, falling back to local JSON store:', (err as Error).message);
    readDb();
  }
}

export async function checkPostgresHealth(): Promise<boolean> {
  if (!pgPool) return false;
  try {
    await pgPool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export function readDb(): DatabaseSchema {
  if (memoryCache) return memoryCache;
  ensureDirectories();

  if (!fs.existsSync(DB_FILE)) {
    const initial = buildInitialSeed();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    memoryCache = initial;
    return memoryCache;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    memoryCache = hydrateSchema(JSON.parse(raw) as Partial<DatabaseSchema>);
    return memoryCache;
  } catch {
    const fallback = buildInitialSeed();
    fs.writeFileSync(DB_FILE, JSON.stringify(fallback, null, 2), 'utf8');
    memoryCache = fallback;
    return memoryCache;
  }
}

export function writeDb(data: DatabaseSchema): void {
  ensureDirectories();
  memoryCache = data;
  const activeFile = testIsolation ? TEST_DB_FILE : DB_FILE;
  const tempFile = `${activeFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempFile, activeFile);

  if (pgPool && pgReady && !testIsolation) {
    pgPool
      .query(
        `INSERT INTO crm_live_state (id, payload, updated_at) VALUES ('primary', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        [JSON.stringify(data)]
      )
      .catch((err) => console.error('Failed to sync snapshot to PostgreSQL:', (err as Error).message));
  }
}

export function updateDb<T>(mutator: (db: DatabaseSchema) => T): T {
  const db = readDb();
  const result = mutator(db);
  writeDb(db);
  return result;
}

export function resetDbForTests(customSeed?: DatabaseSchema): void {
  testIsolation = true;
  pgReady = false;
  memoryCache = customSeed || buildInitialSeed();
  writeDb(memoryCache);
}
