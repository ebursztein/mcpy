/**
 * Tools by family. Color follows the family, and a tool is a shade of its
 * family's hue, so a tool keeps its color whatever else is on the chart and
 * the pie by type reads with the stacks by tool.
 */

export const FAMILIES = ["fetch", "search", "shopping", "crypto", "stocks", "realestate", "other"] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_LABEL: Record<Family, string> = { fetch: "Fetch", search: "Search", shopping: "Shopping", crypto: "Crypto", stocks: "Stocks", realestate: "Real estate", other: "Other" };

/** Every logged operation, in stack order. */
const MEMBERS: Record<Family, readonly string[]> = {
  fetch: ["fetch", "grep"],
  search: ["search", "papers"],
  shopping: ["shopping", "shopping_fashion", "shopping_item", "shopping_similar", "shopping_cards"],
  crypto: ["crypto_market", "crypto_coin"],
  stocks: ["stock_quote", "stock_history", "stock_fundamentals"],
  realestate: ["realestate_fr_property"],
  other: [],
};

export const familyOf = (tool: string): Family => FAMILIES.find((f) => MEMBERS[f].includes(tool)) ?? "other";

const ORDER = FAMILIES.flatMap((f) => MEMBERS[f]);
const rank = (tool: string) => (ORDER.indexOf(tool) + 1 || ORDER.length + 1);
export const inStackOrder = (tools: Iterable<string>) => [...new Set(tools)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
export const OPERATIONS = ORDER;

/** How far a member's shade moves toward white (or, below 0, black) from its family's hue. */
const SHADES = [0, 0.38, -0.28, 0.6, -0.48];

function mix(hex: string, amount: number): string {
  const target = amount > 0 ? 255 : 0;
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return `#${channels.map((c) => Math.round(c + (target - c) * Math.abs(amount)).toString(16).padStart(2, "0")).join("")}`;
}

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const familyColor = (family: Family) => cssVar(`--chart-${family}`) || "#8a8a85";

export function toolColor(tool: string): string {
  const family = familyOf(tool);
  return mix(familyColor(family), SHADES[Math.max(0, MEMBERS[family].indexOf(tool))] ?? 0);
}
