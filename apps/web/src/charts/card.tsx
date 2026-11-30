/** A chart in its panel, and the same numbers as a table: no value is readable by color alone. */

import { BarChart03, Table } from "@untitledui/icons";
import { useState, type ReactNode } from "react";
import { ButtonUtility } from "../components/button-utility";
import { Empty, Panel } from "../components/states";

export interface TableView {
  head: string[];
  rows: string[][];
}

export function ChartCard({ title, hint, empty, table, children, className }: { title: string; hint?: string; empty: boolean; table: TableView; children: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Panel
      title={title}
      {...(hint ? { hint } : {})}
      {...(className ? { className } : {})}
      actions={empty ? undefined : <ButtonUtility icon={asTable ? BarChart03 : Table} label={asTable ? `${title}: show as a chart` : `${title}: show as a table`} onClick={() => setAsTable(!asTable)} />}
    >
      {empty ? (
        <Empty>No calls in this period.</Empty>
      ) : asTable ? (
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-primary text-tertiary">
              <tr>{table.head.map((h, i) => <th key={h} scope="col" className={`py-1.5 pr-3 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}</tr>
            </thead>
            <tbody className="text-secondary tabular-nums">
              {table.rows.map((row) => (
                <tr key={row.join("|")} className="border-t border-tertiary">{row.map((v, i) => <td key={i} className={`py-1.5 pr-3 ${i ? "text-right" : "break-all"}`}>{v}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </Panel>
  );
}
