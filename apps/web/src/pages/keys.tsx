/** Connecting agents: the MCP address, keys, connected apps, and the daily budget. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/base/buttons/button";
import { Confirm } from "../components/confirm";
import { CopyField } from "../components/copy-field";
import { Empty, Failed, Loading, Panel } from "../components/states";
import { KeysPanel } from "../components/keys-panel";
import { ServerKeysPanel } from "../components/server-keys";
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
      {me.role === "admin" && <ServerKeysPanel />}
      <KeysPanel me={me} />
      <AppsPanel />
    </div>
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
