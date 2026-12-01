import { fileURLToPath } from "node:url";

export const SEED_SQL_PATH = fileURLToPath(
  new URL("../../../packages/engine/seed/recorded-runs.sql", import.meta.url),
);
