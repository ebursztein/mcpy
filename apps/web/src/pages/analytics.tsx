/** What the person (or, for an admin, anyone) used and spent. */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { NativeSelect } from "@/components/base/select/select-native";
import { ChartCard } from "../charts/card";
import { Bars, Donut, StackedBars } from "../charts/charts";
import { LogTable } from "../components/log-table";
import { Failed, Loading } from "../components/states";
import { Tiles } from "../components/tiles";
import { api, type Me } from "../lib/api";
import { count, toolLabel, usd, usdAxis } from "../lib/format";
import { byFamily, byTool, groupTable, stack, timeline, timeTable } from "../lib/series";
import { useTheme } from "../lib/theme";
import { familyColor } from "../lib/tools";

const PERIODS = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
];
const EVERYONE = "*";

export default function AnalyticsPage({ me }: { me: Me }) {
  const search = new URLSearchParams(window.location.search);
  const asked = search.get("client") ?? "";
  const [days, setDays] = useState(7);
  const [client, setClient] = useState(me.role === "admin" ? asked : "");
  const [key, setKey] = useState(search.get("key_label") ?? "");
  const theme = useTheme();
  const admin = me.role === "admin";
  const people = useQuery({ queryKey: ["people"], queryFn: () => api.people(), enabled: admin });
  const view = useQuery({ queryKey: ["analytics", days, client, key], queryFn: () => api.analytics({ days, ...(client ? { client } : {}), ...(key ? { key_label: key } : {}) }), refetchInterval: 60_000, placeholderData: keepPreviousData });
  const a = view.data;
  // The colors come from the theme, so the series are rebuilt when it changes.
  const shaped = useMemo(() => {
    if (!a) return undefined;
    const { bars, labels } = timeline(a.since, days);
    return {
      bars,
      labels,
      calls: stack(a.by_time_tool, bars, (c) => c.calls),
      cost: stack(a.by_time_tool, bars, (c) => c.cost_usd),
      types: byFamily(a.by_tool, (g) => g.calls),
      spend: byTool(a.by_tool, (g) => g.cost_usd),
      keys: a.by_key.filter((k) => k.cost_usd > 0),
      time: timeTable(a, bars, labels),
      blue: familyColor("fetch"),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, days, theme]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display-xs font-semibold text-primary">Analytics</h1>
          <p className="text-sm text-tertiary">Days are UTC, as budgets are. Costs are estimates.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {admin && people.data && (
            <NativeSelect
              size="sm"
              className="w-56"
              aria-label="Whose usage"
              value={client}
              onChange={(e) => {
                setClient(e.target.value);
                setKey("");
              }}
              options={[
                { label: "My usage", value: "" },
                { label: "Everyone", value: EVERYONE },
                // Someone past the list's first page, opened from the People page.
                ...(client && client !== EVERYONE && !people.data.people.some((p) => p.client === client) && !people.data.configured_clients.includes(client) ? [{ label: client, value: client }] : []),
                ...people.data.people.filter((p) => p.client !== me.client).map((p) => ({ label: `${p.name || p.email} (${p.client})`, value: p.client })),
                ...people.data.configured_clients.map((c) => ({ label: `${c} (key)`, value: c })),
              ]}
            />
          )}
          {a && (a.by_key.length > 1 || key) && (
            <NativeSelect
              size="sm"
              className="w-44"
              aria-label="Key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              options={[{ label: "All keys", value: "" }, ...[...new Set([...a.by_key.map((k) => k.key), ...(key ? [key] : [])])].sort().map((k) => ({ label: k, value: k }))]}
            />
          )}
          <div role="group" aria-label="Period" className="flex rounded-lg bg-primary shadow-xs ring-1 ring-primary">
            {PERIODS.map((p) => (
              <button key={p.days} type="button" aria-pressed={days === p.days} onClick={() => setDays(p.days)} className="cursor-pointer px-3 py-2 text-sm font-semibold text-secondary outline-brand first:rounded-l-lg last:rounded-r-lg hover:bg-primary_hover focus-visible:outline-2 aria-pressed:bg-active aria-pressed:text-brand-secondary">
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {view.isPending ? (
        <Loading />
      ) : view.error ? (
        <Failed error={view.error} />
      ) : a && shaped ? (
        <div className={`flex flex-col gap-5 transition-opacity ${view.isPlaceholderData ? "opacity-50" : ""}`} aria-busy={view.isPlaceholderData}>
          <Tiles {...(days === 1 ? {} : { period: `Last ${days} days` })} totals={a.totals} today={a.today} {...(client || key ? {} : { budget: me.budget })} />
          <ChartCard title="Requests over time" hint="Calls per tool" empty={!shaped.calls.length} table={shaped.time}>
            <StackedBars categories={shaped.bars} labels={shaped.labels} series={shaped.calls} format={count} />
          </ChartCard>
          <div className="grid gap-5 lg:grid-cols-3">
            <ChartCard className="lg:col-span-2 lg:row-span-2" title="Top sites" hint="Calls per site" empty={!a.top_sites.length} table={groupTable("Site", a.top_sites)}>
              <Bars categories={a.top_sites.map((s) => s.key)} values={a.top_sites.map((s) => s.calls)} name="Calls" color={shaped.blue} format={count} height={600} />
            </ChartCard>
            <ChartCard title="Type of tools" hint="Share of calls" empty={!shaped.types.length} table={groupTable("Tool", a.by_tool, toolLabel)}>
              <Donut slices={shaped.types} format={count} total="calls" />
            </ChartCard>
            <ChartCard title="Cost per key" hint="Keys and connected apps" empty={!a.by_key.length} table={groupTable("Key", a.by_key)}>
              {shaped.keys.length ? <Bars horizontal categories={shaped.keys.map((k) => k.key)} values={shaped.keys.map((k) => k.cost_usd)} name="Cost" color={shaped.blue} format={usd} height={Math.max(140, 60 + shaped.keys.length * 34)} /> : <p className="py-8 text-center text-sm text-tertiary">Everything was free.</p>}
            </ChartCard>
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            <ChartCard className="lg:col-span-2" title="Cost over time" hint="Estimated, per tool" empty={!shaped.calls.length} table={shaped.time}>
              {shaped.cost.length ? <StackedBars categories={shaped.bars} labels={shaped.labels} series={shaped.cost} format={usd} axis={usdAxis} /> : <p className="py-16 text-center text-sm text-tertiary">Everything was free.</p>}
            </ChartCard>
            <ChartCard title="Cost per tool" empty={!shaped.calls.length} table={groupTable("Tool", a.by_tool, toolLabel)}>
              {shaped.spend.length ? <Donut slices={shaped.spend} format={usd} total="spent" height={300} /> : <p className="py-16 text-center text-sm text-tertiary">Everything was free.</p>}
            </ChartCard>
          </div>
          <LogTable days={days} {...(client ? { client } : {})} {...(key ? { keyLabel: key } : {})} />
        </div>
      ) : null}
    </div>
  );
}
