import pg from 'pg';
import { config } from './config.js';

// tstzrange kao tekst parsiramo sami (vidi lib/range.ts) – pg ga vraća kao string.
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export type Queryable = Pick<pg.PoolClient, 'query'>;

/**
 * Izvršava funkciju unutar transakcije (BEGIN/COMMIT/ROLLBACK).
 * Svaka operacija koja mijenja rezervacije ide kroz ovo, pa je atomarna.
 */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
