/** The real estate MCP tools: mounted by registerMcpyTools, rendered here. */

import type { McpServer } from "@modelcontextprotocol/server";
import { openOutput } from "./api/output.js";
import { advertised } from "./api/input.js";
import { ToolName } from "./api/routes.js";
import { toMcpyError } from "./errors.js";
import type { McpyApi } from "./schemas.js";
import { FrPropertyInputSchema, FrPropertyResultSchema, type FrPropertyResult } from "./schemas-realestate-fr.js";
import { RiskLevel, SectionStatus, type Estimate, type Fact } from "./schemas-realestate.js";

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

const n = (v: number) => (Math.abs(v) >= 1_000 ? Math.round(v).toLocaleString("en-US") : String(v));
const line = (label: string, parts: (string | undefined | false)[]) => {
  const said = parts.filter((p): p is string => !!p);
  return said.length ? [`${label}: ${said.join(" · ")}`] : [];
};
const estimate = (e: Estimate, unit: string) => `${n(e.value)}${unit} (${n(e.low)}-${n(e.high)}, ${e.confidence} confidence, evidence ${e.evidence})`;
const signed = (v: number) => `${v >= 0 ? "+" : ""}${v}%`;
const fact = (f: Fact<string | number | boolean>) => `${f.value}${f.conflicts ? ` [${f.source}; ${f.conflicts.map((c) => `${c.source} says ${c.value}`).join(", ")}]` : ""}`;

export function renderFrProperty(r: FrPropertyResult): string {
  const { place: p, value: v, rent, building: b } = r;
  const facts = Object.entries(r.facts).flatMap(([name, f]) => (f ? [`${name} ${fact(f as Fact<string | number | boolean>)}`] : []));
  return [
    `${p.label} (${p.precision}${p.parcel_id ? `, parcel ${p.parcel_id}` : ""})`,
    ...line("Not sure", [p.alternatives && `could also be ${p.alternatives.join("; ")}`]),
    ...(r.listing ? line("Listing", [r.listing.title, r.listing.price_eur !== undefined && `${n(r.listing.price_eur)} €`, r.listing.days_listed !== undefined && `${r.listing.days_listed} days listed`, r.listing.price_dropped && "price dropped"]) : []),
    ...line("Facts", facts),
    ...line("Building", [b?.dwellings !== undefined && `${b.dwellings} dwellings`, b?.levels !== undefined && `${b.levels} levels`, b?.energy_classes && `energy classes ${Object.entries(b.energy_classes).map(([c, k]) => `${c}:${k}`).join(" ")}`]),
    ...line("Value", [
      v.estimate && estimate(v.estimate, " €"),
      v.price_per_m2 && estimate(v.price_per_m2, " €/m²"),
      v.subject_asking_vs_estimate_pct !== undefined && `asking ${signed(v.subject_asking_vs_estimate_pct)} vs estimate`,
      v.asking_over_sold_pct !== undefined && `ads nearby ${signed(v.asking_over_sold_pct)} vs sold`,
    ]),
    ...(v.market ? line("Market", [`${v.market.area} ${n(v.market.price_per_m2)} €/m² at ${v.market.as_of}`, v.market.change_1y_pct !== undefined && `${signed(v.market.change_1y_pct)} in a year`]) : []),
    ...v.comparables.map((c) => `- ${c.date} ${n(c.price_eur)} € ${c.area_m2} m² ${n(c.price_per_m2!)} €/m² (${n(c.adjusted_price_per_m2)} adjusted), ${c.distance_m} m, ${c.address}`),
    ...(r.history.length ? [`Past sales here: ${r.history.slice(0, 5).map((s) => `${s.date} ${n(s.price_eur)} €${s.area_m2 ? ` ${s.area_m2} m²` : ""} (${s.match})`).join("; ")}`] : []),
    ...line("Rent", [
      rent.unfurnished ? estimate(rent.unfurnished, " €/month") : rent.unfurnished_per_m2 && estimate(rent.unfurnished_per_m2, " €/m²/month"),
      rent.furnished && `furnished ${n(rent.furnished.value)} €/month`,
      rent.cap && `cap ${rent.cap.in_force ? (rent.cap.unfurnished_per_m2 ? `${rent.cap.unfurnished_per_m2.low}${rent.cap.unfurnished_per_m2.high !== rent.cap.unfurnished_per_m2.low ? `-${rent.cap.unfurnished_per_m2.high}` : ""} €/m² without charges` : "in force") : "law applies, no order in force found"}`,
      rent.gross_yield_pct !== undefined && `gross yield ${rent.gross_yield_pct}%`,
    ]),
    ...line("Risks", r.risks?.exposed.filter((x) => x.level !== RiskLevel.None).map((x) => `${x.hazard} ${x.level}${x.detail ? ` (${x.detail})` : ""}`) ?? []),
    ...line("Planning", [...(r.planning?.zones.map((z) => `${z.code}${z.label ? ` ${z.label}` : ""}`) ?? []), ...(r.planning?.constraints.map((c) => `${c.kind} x${c.count}`) ?? [])]),
    ...r.rules.map((x) => `Rule ${x.rule} (${x.status}${x.from ? ` from ${x.from}` : ""}): ${x.detail}`),
    ...r.coverage.filter((c) => c.status !== SectionStatus.Ok && c.reasons).map((c) => `Coverage ${c.section}: ${c.status}; ${c.reasons!.join("; ")}`),
    `(cache: ${r.meta.cache}; every figure with its basis is in structuredContent)`,
  ].join("\n");
}

export function registerRealEstateTools(server: McpServer, api: McpyApi, allowed: ReadonlySet<string>): void {
  if (!allowed.has(ToolName.RealEstateFrProperty)) return;
  server.registerTool(
    ToolName.RealEstateFrProperty,
    {
      title: "French Property",
      description:
        "Everything about one home in France, in one call: facts (area, year, energy class, with conflicts between sources), what it would sell for (one estimate with its range and the comparable recorded sales), past sales, market rent with any legal cap and the gross yield, risks, planning, and the rules that apply (energy rental ban, rent control, audits). Give an address, a listing url (bienici.com, pap.fr, seloger.com) or lat and lon; add area_m2, rooms, floor and property_type when known: they sharpen everything. Coverage says what is missing and what to pass. Figures, not advice.",
      inputSchema: advertised(FrPropertyInputSchema),
      outputSchema: openOutput(FrPropertyResultSchema),
      annotations: READ_ONLY,
    },
    async (input) =>
      api.realestate.frProperty(input).then(
        (r) => ({ content: [{ type: "text" as const, text: renderFrProperty(r) }], structuredContent: r as unknown as Record<string, unknown> }),
        (err: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(toMcpyError(err).toJSON()) }], isError: true }),
      ),
  );
}
