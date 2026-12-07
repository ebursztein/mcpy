/** The owner's page: who signed in, what each may do, and the budgets they ask for. */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { PersonRow } from "../components/person-row";
import { Empty, Failed, Loading, Panel } from "../components/states";
import { TopUpBadge } from "../components/top-up";
import { api, type Me, type TopUp } from "../lib/api";
import { day, usd } from "../lib/format";
import { useSettled } from "../lib/settled";

export function AdminPage({ me }: { me: Me }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const settled = useSettled(search);
  const people = useQuery({ queryKey: ["people", page, settled], queryFn: () => api.people({ page, search: settled }), placeholderData: keepPreviousData });
  if (people.isPending) return <Loading />;
  if (people.error) return <Failed error={people.error} />;
  const { everyone, default_cap_usd, total, page_size } = people.data;
  const pages = Math.max(1, Math.ceil(total / page_size));
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-display-xs font-semibold text-primary">People</h1>
        <p className="text-sm text-tertiary">
          People on the default budget spent {usd(everyone.spent_usd)} of their shared {usd(everyone.cap_usd)} today. A new person gets {usd(default_cap_usd)} a day; a budget you set is theirs alone, outside the shared one.
        </p>
      </div>
      <TopUps names={new Map(people.data.people.map((p) => [p.client, p.name || p.email]))} />
      <Panel
        title={`${total} ${total === 1 ? "person" : "people"}`}
        actions={
          <Input
            size="sm"
            className="w-56"
            aria-label="Search people"
            placeholder="Name, email or client"
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
          />
        }
      >
        {people.data.people.length === 0 ? <Empty>{settled ? "No one matches." : "No one has signed in yet."}</Empty> : <ul className="divide-y divide-secondary">{people.data.people.map((p) => <PersonRow key={p.client} person={p} isMe={p.client === me.client} tools={people.data.tools} defaultCap={default_cap_usd} />)}</ul>}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-between gap-3">
            <Button size="sm" color="secondary" isDisabled={page <= 1} onPress={() => setPage(page - 1)}>Previous</Button>
            <p className="text-sm text-tertiary">Page {page} of {pages}</p>
            <Button size="sm" color="secondary" isDisabled={page >= pages} onPress={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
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
