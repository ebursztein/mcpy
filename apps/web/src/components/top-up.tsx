/** Today's budget, and asking for a bigger one. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/base/badges/badges";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { api, type Me, type TopUp } from "../lib/api";
import { day, usd } from "../lib/format";
import { Failed, Panel } from "./states";
import { BudgetMeter, budgetNote } from "./tiles";

export const TopUpBadge = ({ status }: { status: TopUp["status"] }) => <Badge type="pill-color" size="sm" color={status === "approved" ? "success" : status === "refused" ? "gray" : "warning"}>{status}</Badge>;

/** An admin asks no one: they set their own. */
function SetBudget({ me }: { me: Me }) {
  const client = useQueryClient();
  const [amount, setAmount] = useState(String(me.budget.cap_usd));
  const set = useMutation({ mutationFn: () => api.changePerson(me.client, { cap_usd: Number(amount) }), onSuccess: () => client.invalidateQueries() });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    set.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
      <Input className="w-36" size="sm" label="Daily budget (USD)" type="number" inputMode="decimal" value={amount} onChange={setAmount} />
      <Button type="submit" size="sm" color="secondary" isDisabled={amount.trim() === "" || !(Number(amount) >= 0) || Number(amount) === me.budget.cap_usd || set.isPending}>Set</Button>
      {set.error && <Failed error={set.error} />}
    </form>
  );
}

export function TopUpPanel({ me }: { me: Me }) {
  const client = useQueryClient();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const topups = useQuery({ queryKey: ["topups"], queryFn: api.topups });
  const ask = useMutation({
    mutationFn: () => api.askTopUp(Number(amount), note.trim()),
    onSuccess: () => {
      setAmount("");
      setNote("");
      void client.invalidateQueries({ queryKey: ["topups"] });
    },
  });
  const waiting = topups.data?.topups.some((t) => t.status === "pending");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask.mutate();
  };
  return (
    <Panel title="Daily budget" hint={me.budget.call_fee_usd > 0 ? "What your calls may cost in a day: paid sources, plus a tiny fee on every call. Past it, calls stop until 00:00 UTC." : "What your paid calls may cost in a day. Cached and free sources keep working past it."}>
      <p className="text-lg font-semibold text-primary">{usd(me.budget.spent_usd)} of {usd(me.budget.cap_usd)} today</p>
      <BudgetMeter budget={me.budget} />
      <p className="mt-1 text-sm text-tertiary">{budgetNote(me.budget)}</p>
      {me.role === "admin" ? (
        <SetBudget me={me} />
      ) : waiting ? (
        <p className="mt-4 text-sm text-secondary">Your request is waiting for an answer.</p>
      ) : (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
          <Input className="w-36" size="sm" label="New daily budget" type="number" inputMode="decimal" placeholder="1.00" value={amount} onChange={setAmount} />
          <Input className="min-w-40 flex-1" size="sm" label="What for" placeholder="Shoe search for the weekend" value={note} onChange={setNote} maxLength={500} />
          <Button type="submit" size="sm" color="secondary" isDisabled={!(Number(amount) > 0) || !note.trim() || ask.isPending}>Ask</Button>
        </form>
      )}
      {ask.error && <Failed error={ask.error} />}
      {topups.error && <Failed error={topups.error} />}
      {!!topups.data?.topups.length && (
        <ul className="mt-4 flex flex-col gap-2">
          {topups.data.topups.slice(0, 5).map((t) => (
            <li key={t.id} className="flex items-center gap-3 text-sm text-tertiary">
              <TopUpBadge status={t.status} />
              <span className="min-w-0 flex-1 truncate">{usd(t.budget_usd)} a day: {t.note}</span>
              <span>{day(t.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
