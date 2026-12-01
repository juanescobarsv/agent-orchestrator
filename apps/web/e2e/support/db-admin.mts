import { createDb } from "@orchestrator/engine";
import { assertLocalDatabaseUrl } from "@orchestrator/engine/testing";

/** Creates or drops an e2e database. Kept out of the Playwright process, which cannot load the ESM-only engine harness. */
const [command, name, template] = process.argv.slice(2);
const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error("DATABASE_URL_TEST is required");
assertLocalDatabaseUrl(url);
const safe = /^ao_e2e_[a-z0-9_]+$/;
if (!name || !safe.test(name) || (template && !safe.test(template))) {
  throw new Error("database names must match ao_e2e_[a-z0-9_]+");
}

const { pool } = createDb(url, { max: 1 });
try {
  if (command === "create") {
    await pool.query(`create database "${name}"${template ? ` template "${template}"` : ""}`);
  } else if (command === "drop") {
    await pool.query(`drop database if exists "${name}" with (force)`);
  } else {
    throw new Error(`unknown command ${command}`);
  }
} finally {
  await pool.end();
}
