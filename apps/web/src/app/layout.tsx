import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { recordingDate } from "@orchestrator/ai";
import { getEnv } from "@orchestrator/shared";
import { DemoBanner } from "@/components/shell/demo-banner";
import { Badges } from "@/components/shell/badges";
import { Nav } from "@/components/shell/nav";
import { THEME_INIT_SCRIPT } from "@/components/shell/theme";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000",
  ),
  title: "Agent Orchestrator",
  description: "Parallel multi-agent workflows with durable state, human edits and cost telemetry",
  robots:
    process.env.PUBLIC_DEMO === "1"
      ? { index: true, follow: true }
      : { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  const provider = getEnv().AI_PROVIDER;
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg md:grid md:grid-cols-[208px_minmax(0,1fr)]">
        <a
          href="#content"
          className="sr-only rounded-control bg-accent px-3 py-2 text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        >
          Skip to content
        </a>
        <div className="md:border-r md:border-line md:bg-surface">
          <Nav />
        </div>
        <div id="content" tabIndex={-1} className="flex min-w-0 flex-col outline-none">
          {getEnv().PUBLIC_DEMO ? <DemoBanner /> : null}
          <Badges provider={provider} recordedOn={provider === "replay" ? recordingDate() : null} />
          {children}
        </div>
      </body>
    </html>
  );
}
