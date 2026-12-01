import { ImageResponse } from "next/og";

export const alt = "Agent Orchestrator: parallel agent workflows with durable state";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0b0b0c";
const SURFACE = "#111113";
const BORDER = "#313137";
const TEXT = "#ededef";
const TEXT_2 = "#a3a3ad";
const ACCENT = "#8c96ff";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: BG,
          color: TEXT,
          padding: 64,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 28, color: ACCENT }}>
          <div style={{ width: 8, height: 40, background: ACCENT, borderRadius: 4 }} />
          Precision console
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 84, fontWeight: 700, letterSpacing: -2 }}>Agent Orchestrator</div>
          <div style={{ fontSize: 36, color: TEXT_2, maxWidth: 900 }}>
            A lead agent plans a DAG. Workers run it in parallel with leases, checkpoints, token budgets,
            human edits and resume.
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, fontSize: 24 }}>
          {["Postgres queue", "Fenced commits", "Synthetic data"].map((label) => (
            <div
              key={label}
              style={{
                display: "flex",
                padding: "10px 20px",
                background: SURFACE,
                border: `2px solid ${BORDER}`,
                borderRadius: 8,
                color: TEXT_2,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
