import { log } from "@orchestrator/shared";

/** An unexpected failure answers 500 internal_error with no message, stack, host or variable name. */
export function scrubErrors<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      log.error("route.failed", { code: error instanceof Error ? error.name : "unknown" });
      return Response.json(
        { error: "internal_error" },
        { status: 500, headers: { "cache-control": "no-store" } },
      );
    }
  };
}
