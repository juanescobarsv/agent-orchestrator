export type LogLevel = "info" | "warn" | "error";

export type LogContext = {
  runId?: string;
  taskKey?: string;
  attemptNo?: number;
  code?: string;
};

export type LogSink = (line: string) => void;

const CONTEXT_KEYS = ["runId", "taskKey", "attemptNo", "code"] as const;

export function createLogger(sink: LogSink = (line) => console.log(line)) {
  const emit = (level: LogLevel, event: string, ctx: LogContext = {}) => {
    const entry: Record<string, unknown> = { ts: new Date().toISOString(), level, event };
    for (const key of CONTEXT_KEYS) if (ctx[key] !== undefined) entry[key] = ctx[key];
    sink(JSON.stringify(entry));
  };
  return {
    info: (event: string, ctx?: LogContext) => emit("info", event, ctx),
    warn: (event: string, ctx?: LogContext) => emit("warn", event, ctx),
    error: (event: string, ctx?: LogContext) => emit("error", event, ctx),
  };
}

export const log = createLogger();
