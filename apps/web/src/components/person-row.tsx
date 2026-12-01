/** One person on the admin page: what they spent, and what they may do. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/base/badges/badges";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { api, type AdminPerson } from "../lib/api";
import { ago, usd } from "../lib/format";
import { go } from "../lib/router";
import { Confirm } from "./confirm";
import { Failed } from "./states";

export function PersonRow({ person, isMe, tools, defaultCap }: { person: AdminPerson; isMe: boolean; tools: Record<"user" | "admin", string[]>; defaultCap: number }) {
  const [open, setOpen] = useState(false);
  const waiting = !person.approved && !person.blocked;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <div className="min-w-48 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-primary">
            {person.name || person.email}
            {person.role === "admin" && <Badge type="pill-color" size="sm" color="brand">admin</Badge>}
            {person.is_app && <Badge type="pill-color" size="sm" color="gray">app</Badge>}
            {!person.approved && !person.blocked && <Badge type="pill-color" size="sm" color="warning">waiting</Badge>}
            {person.blocked && <Badge type="pill-color" size="sm" color="error">blocked</Badge>}
          </p>
          <p className="text-sm break-all text-tertiary">{(person.is_app ? ["An app's key, no sign-in", person.client] : [person.email, person.client, person.accounts.join(", ")]).join(" · ")}</p>
        </div>
        <p className="text-sm text-tertiary tabular-nums">{usd(person.spent_usd)} of {usd(person.cap_usd)} today</p>
        <p className="text-sm text-tertiary">Seen {ago(person.last_seen_at)}</p>
        <div className="flex gap-2">
          <Button size="sm" color="secondary" onPress={() => go(`/?client=${person.client}`)}>Usage</Button>
          <Button size="sm" color={waiting && !open ? "primary" : "secondary"} aria-expanded={open} onPress={() => setOpen(!open)}>{open ? "Close" : waiting ? "Review" : "Change"}</Button>
        </div>
      </div>
      {/* Rebuilt when what it edits changes elsewhere (an approved request): a save must not put the old value back. */}
      {open && <Editor key={JSON.stringify([person.role, person.own_cap_usd, person.own_tools, person.approved])} person={person} isMe={isMe} tools={tools} defaultCap={defaultCap} />}
    </li>
  );
}

function Editor({ person, isMe, tools, defaultCap }: { person: AdminPerson; isMe: boolean; tools: Record<"user" | "admin", string[]>; defaultCap: number }) {
  const client = useQueryClient();
  const allowed = tools[person.role];
  const [cap, setCap] = useState(person.own_cap_usd === null ? "" : String(person.own_cap_usd));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(person.own_tools ?? allowed));
  const change = useMutation({
    mutationFn: (c: Parameters<typeof api.changePerson>[1]) => api.changePerson(person.client, c),
    onSuccess: () => client.invalidateQueries({ queryKey: ["people"] }),
  });
  const everyTool = allowed.every((t) => chosen.has(t));
  const save = (approve: boolean) => change.mutate({ ...(approve ? { approved: true as const } : {}), cap_usd: cap === "" ? null : Number(cap), tools: everyTool ? null : allowed.filter((t) => chosen.has(t)) });
  const fixed = isMe || person.admin_by_config;
  return (
    <div className="mt-3 flex flex-col gap-4 rounded-lg bg-secondary p-4">
      <Input className="w-56" size="sm" type="number" label="Daily budget (USD)" hint={`Empty: the default, ${usd(defaultCap)}`} value={cap} onChange={setCap} />
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-secondary">Tools</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {allowed.map((t) => (
            <label key={t} className="flex items-center gap-2 text-sm text-secondary">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-bg-brand-solid)]"
                checked={chosen.has(t)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(t);
                  else next.delete(t);
                  setChosen(next);
                }}
              />
              {t}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button size="sm" isDisabled={change.isPending || chosen.size === 0 || (cap !== "" && !(Number(cap) >= 0))} onPress={() => save(!person.approved)}>{person.approved ? "Save" : "Approve"}</Button>
        {!fixed && (
          <>
            {person.blocked ? (
              <Button size="sm" color="secondary" onPress={() => change.mutate({ blocked: false })}>Unblock</Button>
            ) : (
              <Confirm trigger={<Button size="sm" color="secondary-destructive">{person.approved ? "Block" : "Refuse"}</Button>} title={`${person.approved ? "Block" : "Refuse"} ${person.name || person.email}?`} action={person.approved ? "Block" : "Refuse"} onConfirm={() => change.mutate({ blocked: true })}>
                {person.is_app ? "Its key stops working at once." : "Their keys and connected apps stop working at once, and they cannot use the site."} {" "}You can unblock {person.is_app ? "it" : "them"}.
              </Confirm>
            )}
            {person.approved && !person.is_app && <Confirm
              trigger={<Button size="sm" color="secondary">{person.role === "admin" ? "Make a user" : "Make an admin"}</Button>}
              title={person.role === "admin" ? `Make ${person.name || person.email} a user?` : `Make ${person.name || person.email} an admin?`}
              action={person.role === "admin" ? "Make a user" : "Make an admin"}
              onConfirm={() => change.mutate({ role: person.role === "admin" ? "user" : "admin" })}
            >
              {person.role === "admin" ? "They lose this page and everyone's usage." : "They can see everyone's usage, change anyone's budget, and are not under the shared daily ceiling."}
            </Confirm>}
          </>
        )}
      </div>
      {change.error && <Failed error={change.error} />}
    </div>
  );
}
