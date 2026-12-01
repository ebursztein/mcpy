/** The signed-in frame: brand, pages, and who is signed in. */

import { BarChart03, Key01, LogOut01, Users01 } from "@untitledui/icons";
import type { FC, ReactNode } from "react";
import { ButtonUtility } from "./button-utility";
import { auth, type Me } from "../lib/api";
import { go } from "../lib/router";

const PAGES: { path: string; label: string; icon: FC<{ className?: string }>; admin?: boolean }[] = [
  { path: "/", label: "Analytics", icon: BarChart03 },
  { path: "/keys", label: "Keys and budget", icon: Key01 },
  { path: "/admin", label: "People", icon: Users01, admin: true },
];

export const Brand = () => (
  <span className="flex items-center gap-2.5 text-md font-semibold whitespace-nowrap text-primary">
    <img src="/favicon.svg" alt="" className="size-7" />
    Omni Toolkit
  </span>
);

export function Shell({ me, path, children }: { me: Me; path: string; children: ReactNode }) {
  const current = PAGES.some((p) => p.path === path && (!p.admin || me.role === "admin")) ? path : "/";
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-secondary bg-primary">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-6">
          <Brand />
          <nav aria-label="Pages" className="order-last flex w-full scrollbar-hide gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {PAGES.filter((p) => !p.admin || me.role === "admin").map(({ path: to, label, icon: Icon }) => (
              <a
                key={to}
                href={to}
                aria-current={current === to ? "page" : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  go(to);
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold whitespace-nowrap text-secondary outline-brand sm:px-3 hover:bg-primary_hover focus-visible:outline-2 aria-[current=page]:bg-active aria-[current=page]:text-brand-secondary"
              >
                <Icon className="hidden size-4.5 sm:block" />
                {label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-3">
            <div className="hidden min-w-0 text-right sm:block">
              <p className="truncate text-sm font-semibold text-primary">{me.name || me.client}</p>
              <p className="truncate text-xs text-tertiary">{me.email}</p>
            </div>
            <ButtonUtility icon={LogOut01} label="Sign out" onClick={() => void auth.signOut().then(() => window.location.assign("/"))} />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
