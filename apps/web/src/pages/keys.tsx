/** Connecting agents: the MCP address, keys, connected apps, and the daily budget. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Confirm } from "../components/confirm";
import { CopyField } from "../components/copy-field";
import { Empty, Failed, Loading, Panel } from "../components/states";
import { TopUpPanel } from "../components/top-up";
import { api, type Me } from "../lib/api";
import { ago, day } from "../lib/format";

export function KeysPage({ me }: { me: Me }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-display-xs font-semibold text-primary">Keys and budget</h1>
        <p className="text-sm text-tertiary">Connect your agents, and see what they may spend.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Connect Claude or ChatGPT" hint="Add this address as a connector and sign in when it asks. No key needed.">
          <CopyField label="MCP address" value={me.mcp_url} />
        </Panel>
        <TopUpPanel me={me} />
      </div>
      <KeysPanel me={me} />
      <AppsPanel />
    </div>
  );
}

function KeysPanel({ me }: { me: Me }) {
  const client = useQueryClient();
  const [label, setLabel] = useState("");
  const keys = useQuery({ queryKey: ["keys"], queryFn: api.keys });
  const changed = () => client.invalidateQueries({ queryKey: ["keys"] });
  const create = useMutation({
    mutationFn: api.createKey,
    onSuccess: () => {
      setLabel("");
      void changed();
    },
  });
  const revoke = useMutation({ mutationFn: api.revokeKey, onSettled: changed });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (label.trim()) create.mutate(label.trim());
  };
  return (
    <Panel title="API keys" hint="For scripts, and agents that can only be given a link. A key is shown once: a lost one is replaced, not recovered.">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Input className="w-64" size="sm" label="Name" placeholder="script, laptop, n8n" hint="Lowercase letters, digits, - and _" value={label} onChange={setLabel} maxLength={63} pattern="[a-z0-9][a-z0-9_\-]*" />
        <Button type="submit" size="sm" className="mb-6.5" isDisabled={!label.trim() || create.isPending}>Create key</Button>
      </form>
      {create.error && <Failed error={create.error} />}
      {create.data && (
        <div className="my-4 flex flex-col gap-4 rounded-xl bg-success-primary p-4 ring-1 ring-secondary">
          <p className="text-sm font-medium text-success-primary">Copy your key now: it is not shown again.</p>
          <CopyField label="Key" value={create.data.key} />
          <CopyField label="Connector link, for agents that take no key" value={`${me.mcp_url}?key=${create.data.key}`} />
        </div>
      )}
      {keys.isPending ? (
        <Loading />
      ) : keys.error ? (
        <Failed error={keys.error} />
      ) : keys.data.keys.length === 0 ? (
        <Empty>No keys yet.</Empty>
      ) : (
        <ul className="divide-y divide-secondary">
          {keys.data.keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
              <div className="min-w-40 flex-1">
                <p className="text-sm font-semibold text-primary">{k.label}</p>
                <p className="font-mono text-sm text-tertiary">{k.start}…</p>
              </div>
              <p className="text-sm text-tertiary">Created {day(k.created_at)}</p>
              <p className="text-sm text-tertiary">Used {ago(k.last_used_at)}</p>
              <Confirm trigger={<Button size="sm" color="secondary-destructive">Revoke</Button>} title={`Revoke ${k.label}?`} action="Revoke" onConfirm={() => revoke.mutate(k.id)}>
                Whatever uses this key stops working at once. This cannot be undone.
              </Confirm>
            </li>
          ))}
        </ul>
      )}
      {revoke.error && <Failed error={revoke.error} />}
    </Panel>
  );
}

function AppsPanel() {
  const client = useQueryClient();
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps });
  const disconnect = useMutation({ mutationFn: api.disconnect, onSettled: () => client.invalidateQueries({ queryKey: ["apps"] }) });
  return (
    <Panel title="Connected apps" hint="Apps you signed in to your tools.">
      {apps.isPending ? (
        <Loading />
      ) : apps.error ? (
        <Failed error={apps.error} />
      ) : apps.data.apps.length === 0 ? (
        <Empty>No app is connected.</Empty>
      ) : (
        <ul className="divide-y divide-secondary">
          {apps.data.apps.map((a) => (
            <li key={a.client_id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
              <p className="min-w-40 flex-1 text-sm font-semibold text-primary">{a.name ?? "An app"}</p>
              <p className="text-sm text-tertiary">Connected {day(a.connected_at)}</p>
              <p className="text-sm text-tertiary">Last signed in {ago(a.last_token_at)}</p>
              <Confirm trigger={<Button size="sm" color="secondary-destructive">Disconnect</Button>} title={`Disconnect ${a.name ?? "this app"}?`} action="Disconnect" onConfirm={() => disconnect.mutate(a.client_id)}>
                It stops working at once. You can connect it again by signing in from the app.
              </Confirm>
            </li>
          ))}
        </ul>
      )}
      {disconnect.error && <Failed error={disconnect.error} />}
    </Panel>
  );
}
