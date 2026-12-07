/** The states every page shares: loading, failed, empty, and the plain panel. */

import type { ReactNode } from "react";

export const Center = ({ children }: { children: ReactNode }) => <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6">{children}</main>;

export const Loading = () => <p role="status" className="p-6 text-center text-sm text-tertiary">Loading</p>;

export const Failed = ({ error }: { error: Error }) => <p role="alert" className="p-4 text-sm text-error-primary">{error.message}</p>;

export const Empty = ({ children }: { children: ReactNode }) => <p className="p-6 text-center text-sm text-tertiary">{children}</p>;

export function Panel({ title, hint, actions, children, className = "" }: { title?: string; hint?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-w-0 flex-col rounded-xl bg-primary shadow-xs ring-1 ring-secondary ${className}`}>
      {title && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
          <div className="min-w-0">
            <h2 className="text-md font-semibold text-primary">{title}</h2>
            {hint && <p className="text-sm text-tertiary">{hint}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="min-w-0 flex-1 p-5 pt-3">{children}</div>
    </section>
  );
}
