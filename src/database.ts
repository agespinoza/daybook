import { Client } from "pg";

/** Opens a connection, runs the work, and closes the connection even if the work fails. */
export async function withDatabase<T>(connectionString: string, work: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString });
  // A query that loses its connection fails by itself. This is for the notice that comes between
  // queries or while closing: without a listener, it would be an uncaught error.
  db.on("error", () => {});
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}
