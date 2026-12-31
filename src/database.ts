import { Client, Pool, type ClientBase } from "pg";

/** Runs some work with a connection, and gives the connection back even if the work fails. */
export type Database = <T>(work: (db: ClientBase) => Promise<T>) => Promise<T>;

// A query that loses its connection fails by itself. This is for the notice that comes between
// queries or while closing: without a listener, it would be an uncaught error.
const ignore = () => {};

/** A new connection each time. On Workers, requests cannot share one, and Hyperdrive keeps the real ones open. */
export function connectOnce(connectionString: string): Database {
  return async (work) => {
    const db = new Client({ connectionString });
    db.on("error", ignore);
    await db.connect();
    try {
      return await work(db);
    } finally {
      await db.end();
    }
  };
}

/** Up to 10 connections that are used again. When all are busy, a request waits for its turn. */
export function pooled(connectionString: string): { database: Database; close: () => Promise<void> } {
  const pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5_000 });
  pool.on("error", ignore);
  const database: Database = async (work) => {
    const db = await pool.connect();
    try {
      return await work(db);
    } finally {
      db.release();
    }
  };
  return { database, close: () => pool.end() };
}
