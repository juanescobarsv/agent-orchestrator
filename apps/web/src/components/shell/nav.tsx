"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "./theme-toggle";

export const NAV_LINKS = [{ href: "/", label: "Runs" }] as const;

export function isActive(href: string, pathname: string | null): boolean {
  if (pathname === null) return false;
  if (href === "/") return pathname === "/" || pathname.startsWith("/runs/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({ pathname }: { pathname: string | null }) {
  return (
    <ul className="flex gap-1 md:flex-col">
      {NAV_LINKS.map((l) => {
        const on = isActive(l.href, pathname);
        return (
          <li key={l.href}>
            <Link
              href={l.href}
              aria-current={on ? "page" : undefined}
              className={`relative flex min-h-11 items-center rounded-control px-3 text-sm md:min-h-8 md:px-2 ${
                on
                  ? "bg-raised font-medium text-fg before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                  : "text-fg-2 hover:bg-raised hover:text-fg"
              }`}
            >
              {l.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function ActiveNavList() {
  return <NavList pathname={usePathname()} />;
}

/** App chrome: a 208 px sidebar from `md`, a top bar below it. One `Main` navigation either way. */
export function Nav() {
  return (
    <header className="border-b border-line bg-surface md:sticky md:top-0 md:flex md:h-dvh md:w-[208px] md:flex-col md:border-b-0">
      <div className="flex items-center justify-between gap-2 px-4 py-2 md:px-3 md:pt-4 md:pb-3">
        <Link
          href="/"
          className="flex min-h-11 items-center gap-2 rounded-control px-1 text-sm font-semibold md:min-h-0"
        >
          <span
            aria-hidden="true"
            className="grid size-5 place-items-center rounded-tag bg-fg font-mono text-2xs font-bold text-bg"
          >
            AO
          </span>
          Orchestrator
        </Link>
        <div className="md:hidden">
          <ThemeToggle />
        </div>
      </div>
      <nav aria-label="Main" className="px-2 pb-2 md:flex-1">
        <Suspense fallback={<NavList pathname={null} />}>
          <ActiveNavList />
        </Suspense>
      </nav>
      <div className="hidden border-t border-line px-3 py-3 md:block">
        <ThemeToggle />
      </div>
    </header>
  );
}
