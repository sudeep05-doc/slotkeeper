import { mkdirSync, readFileSync } from 'node:fs';
import pg from 'pg';

export type Row = Record<string, any>;
export interface Sql {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Sql {
  tx<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

/** A real Postgres server when a URL is given, otherwise Postgres embedded in this process. */
export async function openDb(url: string, dataDir?: string): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 8, idleTimeoutMillis: 20_000 });
    pool.on('error', (e) => console.error('Idle database connection failed:', e.message));
    await pool.query(schema);
    const wrap = (c: pg.Pool | pg.PoolClient): Sql => ({ query: async (t, p) => (await c.query(t, p as any[])).rows as any });
    return {
      ...wrap(pool),
      // Two busy transactions can block each other. Postgres then stops one, and it is safe to run it again.
      tx: (work) => retry(() => once(work)),
      close: () => pool.end(),
    };
    async function once<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    }
  }

  // Loaded only when needed: the embedded database uses far more memory than a connection.
  const [{ PGlite }, { btree_gist }] = await Promise.all([import('@electric-sql/pglite'), import('@electric-sql/pglite/contrib/btree_gist')]);
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const lite = await PGlite.create({ ...(dataDir && { dataDir }), extensions: { btree_gist } });
  await lite.exec(schema);
  return {
    query: async (t, p) => (await lite.query(t, p as any[])).rows as any,
    tx: (work) => lite.transaction((t) => work({ query: async (q, p) => (await t.query(q, p as any[])).rows as any })) as any,
    close: () => lite.close(),
  };
}

/** True when Postgres refused a change because the time is already taken. */
export const isTaken = (e: unknown) => (e as { code?: string })?.code === '23P01';

async function retry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= 5 || !['40P01', '40001'].includes((e as { code?: string })?.code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt));
    }
  }
}
