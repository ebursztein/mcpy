/** The call log: every row the filters match, loaded as it is scrolled and drawn only where it is seen. */

import { useInfiniteQuery } from "@tanstack/react-query";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/base/badges/badges";
import { Input } from "@/components/base/input/input";
import { NativeSelect } from "@/components/base/select/select-native";
import { Toggle } from "@/components/base/toggle/toggle";
import { api, type CallRow } from "../lib/api";
import { duration, moment, toolLabel, usd } from "../lib/format";
import { OPERATIONS } from "../lib/tools";
import { Empty, Failed, Loading, Panel } from "./states";

const PAGE_ROWS = 100;
const ROW_HEIGHT = 40;
const FILTER_DELAY_MS = 300;
const COLUMNS = "grid grid-cols-[8.5rem_8.5rem_7rem_minmax(14rem,1fr)_7rem_5.5rem_5rem] gap-3";

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, CallRow>();

const STATUS_COLOR: Record<string, "success" | "error" | "warning" | "gray"> = { ok: "success", error: "error", failed: "error", over_budget: "warning", empty: "gray", unsupported: "gray" };

const columns = helper.columns([
  helper.accessor("time", { header: "Time", cell: (c) => moment(c.getValue()) }),
  helper.accessor("tool", { header: "Tool", cell: (c) => toolLabel(c.getValue()) }),
  helper.accessor((r) => r.key_label ?? "", { id: "key", header: "Key", cell: (c) => c.getValue() }),
  helper.accessor((r) => r.query ?? r.domain ?? "", { id: "what", header: "What", cell: (c) => <span title={[c.row.original.store, c.getValue(), c.row.original.error_detail].filter(Boolean).join("\n")}>{c.row.original.store ? `${c.row.original.store}: ` : ""}{c.getValue()}</span> }),
  helper.accessor("status", { header: "Status", cell: (c) => <Badge type="pill-color" size="sm" color={STATUS_COLOR[c.getValue()] ?? "gray"}>{c.row.original.error ?? c.getValue().replace("_", " ")}</Badge> }),
  helper.accessor("duration_ms", { header: "Took", cell: (c) => (c.row.original.cache_hit ? "cache" : duration(c.getValue())) }),
  helper.accessor("cost_usd", { header: "Cost", cell: (c) => (c.getValue() ? usd(c.getValue()) : "free") }),
]);

/** `value`, once it has stopped changing. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value.trim()), FILTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function LogTable({ days, client, keys }: { days: number; client?: string; keys: string[] }) {
  const [tool, setTool] = useState("");
  const [key, setKey] = useState("");
  const [site, setSite] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [paidOnly, setPaidOnly] = useState(false);
  const domain = useSettled(site);
  const filters = { days, client, tool, domain, key_label: key, errors_only: errorsOnly, paid_only: paidOnly };
  const log = useInfiniteQuery({
    queryKey: ["log", filters],
    queryFn: ({ pageParam }) => api.log({ ...filters, limit: PAGE_ROWS, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before,
  });
  const rows = useMemo(() => log.data?.pages.flatMap((p) => p.calls) ?? [], [log.data]);
  return (
    <Panel
      title="Call log"
      hint="Newest first, in your time zone, kept 30 days"
      actions={
        <div className="flex flex-wrap items-center gap-3">
          <NativeSelect size="sm" className="w-40" aria-label="Tool" value={tool} onChange={(e) => setTool(e.target.value)} options={[{ label: "All tools", value: "" }, ...OPERATIONS.map((o) => ({ label: toolLabel(o), value: o }))]} />
          {keys.length > 1 && <NativeSelect size="sm" className="w-36" aria-label="Key" value={key} onChange={(e) => setKey(e.target.value)} options={[{ label: "All keys", value: "" }, ...keys.map((k) => ({ label: k, value: k }))]} />}
          <Input size="sm" className="w-40" aria-label="Site" placeholder="Site, e.g. ebay.com" value={site} onChange={setSite} />
          <Toggle size="sm" label="Errors" isSelected={errorsOnly} onChange={setErrorsOnly} />
          <Toggle size="sm" label="Paid" isSelected={paidOnly} onChange={setPaidOnly} />
        </div>
      }
    >
      {log.isPending ? <Loading /> : log.error ? <Failed error={log.error} /> : rows.length === 0 ? <Empty>No calls match.</Empty> : <Rows rows={rows} more={log.hasNextPage} loading={log.isFetchingNextPage} onMore={() => void log.fetchNextPage()} />}
    </Panel>
  );
}

function Rows({ rows: data, more, loading, onMore }: { rows: CallRow[]; more: boolean; loading: boolean; onMore: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const table = useTable({ features, columns, data });
  const { rows } = table.getRowModel();
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_HEIGHT, overscan: 12 });
  const seen = virtualizer.getVirtualItems();
  const last = seen.at(-1)?.index ?? 0;
  useEffect(() => {
    if (more && !loading && last >= rows.length - 20) onMore();
  }, [last, more, loading, rows.length, onMore]);
  return (
    <div ref={scroller} role="table" aria-label="Call log" aria-rowcount={more ? -1 : rows.length} className="h-120 overflow-auto text-sm">
      <div className="min-w-4xl">
        {table.getHeaderGroups().map((group) => (
          <div key={group.id} role="row" className={`${COLUMNS} sticky top-0 z-10 border-b border-secondary bg-primary py-2 font-medium text-tertiary`}>
            {group.headers.map((h) => <div key={h.id} role="columnheader"><table.FlexRender header={h} /></div>)}
          </div>
        ))}
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {seen.map((item) => {
            const row = rows[item.index]!;
            return (
              <div key={row.id} role="row" aria-rowindex={item.index + 1} className={`${COLUMNS} absolute inset-x-0 items-center border-b border-tertiary text-secondary tabular-nums`} style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}>
                {row.getAllCells().map((cell) => <div key={cell.id} role="cell" className="truncate"><table.FlexRender cell={cell} /></div>)}
              </div>
            );
          })}
        </div>
        {loading && <Loading />}
      </div>
    </div>
  );
}
