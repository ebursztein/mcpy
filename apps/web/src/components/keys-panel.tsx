/** API keys: make one, limit it, revoke it. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/base/badges/badges";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Toggle } from "@/components/base/toggle/toggle";
import { api, type ApiKey, type Me } from "../lib/api";
import { ago, day, usd } from "../lib/format";
import { Confirm } from "./confirm";
import { CopyField } from "./copy-field";
import { Empty, Failed, Loading, Panel } from "./states";

/** An empty limit is none; anything that is not an amount is undefined. */
const limitOf = (text: string): number | null | undefined => (text.trim() === "" ? null : Number(text) >= 0 ? Number(text) : undefined);

export function KeysPanel({ me }: { me: Me }) {
  const client = useQueryClient();
  const [label, setLabel] = useState("");
  const [limit, setLimit] = useState("");
  const [admin, setAdmin] = useState(false);
  const keys = useQuery({ queryKey: ["keys"], queryFn: api.keys });
  const create = useMutation({
    mutationFn: api.createKey,
    onSuccess: () => {
      setLabel("");
      setLimit("");
      setAdmin(false);
      void client.invalidateQueries({ queryKey: ["keys"] });
    },
  });
  const cap = limitOf(limit);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (label.trim() && cap !== undefined) create.mutate({ label: label.trim(), cap_usd: cap, admin });
  };
  return (
    <Panel title="API keys" hint="For scripts, and agents that can only be given a link. A key is shown once: a lost one is replaced, not recovered.">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Input className="w-56" size="sm" label="Name" placeholder="script, laptop, n8n" hint="Lowercase letters, digits, - and _" value={label} onChange={setLabel} maxLength={63} pattern="[a-z0-9][a-z0-9_\-]*" />
        <Input className="w-40" size="sm" type="number" label="Daily limit (USD)" placeholder="None" hint="Within your budget" value={limit} onChange={setLimit} />
        {me.role === "admin" && <Toggle size="sm" className="mb-8" label="Admin key" isSelected={admin} onChange={setAdmin} />}
        <Button type="submit" size="sm" className="mb-6.5" isDisabled={!label.trim() || cap === undefined || create.isPending}>Create key</Button>
      </form>
      {create.error && <Failed error={create.error} />}
      {create.data && (
        <div className="my-4 flex flex-col gap-4 rounded-xl bg-success-primary p-4 ring-1 ring-secondary">
          <p className="text-sm font-medium text-success-primary">Copy your key now: it is not shown again.</p>
          <CopyField label="Key" value={create.data.key} />
          <CopyField label="Connector link, for agents that take no key" value={`${me.mcp_url}?key=${create.data.key}`} />
        </div>
      )}
      {keys.isPending ? <Loading /> : keys.error ? <Failed error={keys.error} /> : keys.data.keys.length === 0 ? <Empty>No keys yet.</Empty> : <ul className="divide-y divide-secondary">{keys.data.keys.map((k) => <KeyRow key={k.id} item={k} />)}</ul>}
    </Panel>
  );
}

function KeyRow({ item }: { item: ApiKey }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState("");
  const changed = () => client.invalidateQueries({ queryKey: ["keys"] });
  const revoke = useMutation({ mutationFn: () => api.revokeKey(item.id), onSettled: changed });
  const change = useMutation({
    mutationFn: (cap: number | null) => api.changeKey(item.id, cap),
    onSuccess: () => {
      setEditing(false);
      void changed();
    },
  });
  const cap = limitOf(limit);
  const edit = () => {
    setLimit(item.cap_usd === null ? "" : String(item.cap_usd));
    setEditing(true);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
      <div className="min-w-40 flex-1">
        <p className="flex items-center gap-2 text-sm font-semibold text-primary">
          {item.label}
          {item.admin && <Badge type="pill-color" size="sm" color="brand">admin</Badge>}
        </p>
        <p className="text-sm text-tertiary">{item.start ? <span className="font-mono">{item.start}…</span> : "Moved from the server"}</p>
      </div>
      {editing ? (
        <div className="flex items-center gap-2">
          <Input className="w-28" size="sm" type="number" aria-label={`Daily limit of ${item.label} in USD, empty for none`} placeholder="None" value={limit} onChange={setLimit} />
          <Button size="sm" isDisabled={cap === undefined || change.isPending} onPress={() => cap !== undefined && change.mutate(cap)}>Save</Button>
          <Button size="sm" color="secondary" onPress={() => setEditing(false)}>Cancel</Button>
        </div>
      ) : (
        <Button size="sm" color="link-gray" aria-label={`Change the daily limit of ${item.label}`} onPress={edit}>{item.cap_usd === null ? "No limit" : `${usd(item.spent_usd ?? 0)} of ${usd(item.cap_usd)} today`}</Button>
      )}
      <p className="text-sm text-tertiary">Added {day(item.created_at)}</p>
      <p className="text-sm text-tertiary">Used {ago(item.last_used_at)}</p>
      <Confirm trigger={<Button size="sm" color="secondary-destructive">Revoke</Button>} title={`Revoke ${item.label}?`} action="Revoke" onConfirm={() => revoke.mutate()}>
        Whatever uses this key stops working at once. This cannot be undone.
      </Confirm>
      {revoke.error && <Failed error={revoke.error} />}
      {change.error && <Failed error={change.error} />}
    </li>
  );
}
