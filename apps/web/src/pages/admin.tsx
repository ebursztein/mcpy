/** The owner's page: who signed in, what each may do, and the budgets they ask for. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { PersonRow } from "../components/person-row";
import { Empty, Failed, Loading, Panel } from "../components/states";
import { TopUpBadge } from "../components/top-up";
import { api, type Me, type TopUp } from "../lib/api";
import { day, usd } from "../lib/format";

export function AdminPage({ me }: { me: Me }) {
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  if (people.isPending) return <Loading />;
  if (people.error) return <Failed error={people.error} />;
  const { everyone, default_cap_usd } = people.data;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-display-xs font-semibold text-primary">People</h1>
        <p className="text-sm text-tertiary">
          Signed-in people spent {usd(everyone.spent_usd)} of {usd(everyone.cap_usd)} together today. A new person gets {usd(default_cap_usd)} a day.
        </p>
      </div>
      <TopUps names={new Map(people.data.people.map((p) => [p.client, p.name || p.email]))} />
      <Panel title={`${people.data.people.length} ${people.data.people.length === 1 ? "person" : "people"}`}>
        {people.data.people.length === 0 ? <Empty>No one has signed in yet.</Empty> : <ul className="divide-y divide-secondary">{people.data.people.map((p) => <PersonRow key={p.client} person={p} isMe={p.client === me.client} tools={people.data.tools} defaultCap={default_cap_usd} />)}</ul>}
      </Panel>
    </div>
  );
}

function TopUps({ names }: { names: Map<string, string> }) {
  const topups = useQuery({ queryKey: ["all-topups"], queryFn: api.allTopUps });
  if (topups.error) return <Failed error={topups.error} />;
  if (!topups.data?.topups.length) return null;
  return (
    <Panel title="Budget requests">
      <ul className="divide-y divide-secondary">
        {topups.data.topups.map((t) => (
          <TopUpRow key={t.id} topup={t} name={names.get(t.client) ?? t.client} />
        ))}
      </ul>
    </Panel>
  );
}

function TopUpRow({ topup, name }: { topup: TopUp; name: string }) {
  const client = useQueryClient();
  const [amount, setAmount] = useState(String(topup.budget_usd));
  const decide = useMutation({
    mutationFn: (status: "approved" | "refused") => api.decideTopUp(topup.id, status, status === "approved" ? Number(amount) : undefined),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: ["all-topups"] }), client.invalidateQueries({ queryKey: ["people"] })]),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <TopUpBadge status={topup.status} />
      <div className="min-w-48 flex-1">
        <p className="text-sm font-semibold text-primary">{name} asks for {usd(topup.budget_usd)} a day</p>
        <p className="text-sm break-words text-tertiary">{topup.note}</p>
      </div>
      <p className="text-sm text-tertiary">{day(topup.created_at)}</p>
      {topup.status === "pending" && (
        <div className="flex items-center gap-2">
          <Input className="w-24" size="sm" type="number" aria-label={`Daily budget for ${name}`} value={amount} onChange={setAmount} />
          <Button size="sm" isDisabled={decide.isPending || !(Number(amount) > 0)} onPress={() => decide.mutate("approved")}>Approve</Button>
          <Button size="sm" color="secondary" isDisabled={decide.isPending} onPress={() => decide.mutate("refused")}>Refuse</Button>
        </div>
      )}
      {decide.error && <Failed error={decide.error} />}
    </li>
  );
}
