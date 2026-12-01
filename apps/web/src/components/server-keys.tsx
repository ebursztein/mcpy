/** The owner's keys still set on the server, and moving them into this account. Gone once they all are. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/base/badges/badges";
import { Button } from "@/components/base/buttons/button";
import { api } from "../lib/api";
import { usd } from "../lib/format";
import { Confirm } from "./confirm";
import { Failed, Panel } from "./states";

export function ServerKeysPanel() {
  const client = useQueryClient();
  const keys = useQuery({ queryKey: ["server-keys"], queryFn: api.serverKeys });
  const move = useMutation({ mutationFn: api.moveServerKeys, onSettled: () => client.invalidateQueries() });
  if (keys.error) return <Failed error={keys.error} />;
  const left = keys.data?.keys.filter((k) => !k.moved) ?? [];
  if (!left.length) return move.data?.moved.length ? <p role="status" className="rounded-xl bg-success-primary p-4 text-sm font-medium text-success-primary ring-1 ring-secondary">{move.data.moved.length} keys moved to your account, with their history.</p> : null;
  return (
    <Panel
      title="Keys set on the server"
      hint="Move them here to see and manage them like any other key. They keep working, with the same value and daily limit."
      actions={
        <Confirm
          trigger={<Button size="sm" isDisabled={move.isPending}>Move {left.length === 1 ? "it" : `all ${left.length}`} here</Button>}
          title="Move these keys to your account?"
          action="Move them"
          onConfirm={() => move.mutate()}
        >
          Their past calls move too, so your analytics show them. Your own daily budget grows by what they may spend together. Moving them back is not built.
        </Confirm>
      }
    >
      <ul className="divide-y divide-secondary">
        {left.map((k) => (
          <li key={k.label} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-2.5">
            <p className="flex min-w-40 flex-1 items-center gap-2 text-sm font-semibold text-primary">
              {k.label}
              {k.admin && <Badge type="pill-color" size="sm" color="brand">admin</Badge>}
            </p>
            <p className="text-sm text-tertiary">{k.cap_usd === null ? "No daily limit" : `${usd(k.cap_usd)} a day`}</p>
          </li>
        ))}
      </ul>
      {move.error && <Failed error={move.error} />}
    </Panel>
  );
}
