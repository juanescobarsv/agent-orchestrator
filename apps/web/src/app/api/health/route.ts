import { log } from "@orchestrator/shared";
import { pingDb } from "@/server/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await pingDb();
    return Response.json({ db: "ok" });
  } catch {
    log.error("health.db_unreachable");
    return Response.json({ db: "down" }, { status: 503 });
  }
}
