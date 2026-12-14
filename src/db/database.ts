import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { PRODUCTS } from '../game/rules.js';
import * as schema from './schema.js';

export type Db = PgliteDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type Database = { db: Db; close: () => Promise<void> };

// Команды запускаются из корня проекта через npm, поэтому пути считаем от него.
const projectRoot = process.cwd();

/** @param dataDir папка с данными; без неё база живёт в памяти (для тестов). */
export async function openDatabase(dataDir?: string): Promise<Database> {
  if (dataDir) mkdirSync(path.dirname(dataDir), { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(projectRoot, 'drizzle') });
  for (const product of PRODUCTS) {
    await db.insert(schema.products).values(product)
      .onConflictDoUpdate({ target: schema.products.id, set: product });
  }
  return { db, close: () => client.close() };
}

export const defaultDataDir = () => process.env.DATA_DIR ?? path.join(projectRoot, 'data', 'pglite');
