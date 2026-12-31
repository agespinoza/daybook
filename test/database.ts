import { readdir, readFile } from "node:fs/promises";
import { withDatabase } from "../src/database";

const SERVER = "postgresql://daybook:local-only@127.0.0.1:5432";
export const TEST_DATABASE = `${SERVER}/daybook_api_test`;

/** The tests use a database of their own, made from the migrations, so they never touch the local data. */
export default async function setup() {
  await withDatabase(`${SERVER}/daybook`, async (db) => {
    await db.query("DROP DATABASE IF EXISTS daybook_api_test WITH (FORCE)");
    await db.query("CREATE DATABASE daybook_api_test");
  });
  await withDatabase(TEST_DATABASE, async (db) => {
    for (const file of (await readdir("postgres/migrations")).sort()) {
      await db.query(await readFile(`postgres/migrations/${file}`, "utf8"));
    }
  });
  return () =>
    withDatabase(`${SERVER}/daybook`, (db) => db.query("DROP DATABASE daybook_api_test WITH (FORCE)").then(() => {}));
}
