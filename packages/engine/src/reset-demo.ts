import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "./db/client";
import { runs } from "./db/schema";

export function resetDemo(db: Db): Promise<{ deleted: number }> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.seeded, false))
      .orderBy(asc(runs.id))
      .for("update");
    if (rows.length === 0) return { deleted: 0 };
    await tx.delete(runs).where(
      inArray(
        runs.id,
        rows.map((r) => r.id),
      ),
    );
    return { deleted: rows.length };
  });
}
