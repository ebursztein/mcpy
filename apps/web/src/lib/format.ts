export const usd = (n: number) => (n !== 0 && Math.abs(n) < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
/** Dollars on an axis: as many decimals as small steps need, and at least the cents. */
export const usdAxis = (n: number) => `$${n.toFixed(4).replace(/0{1,2}$/, "")}`;
export const count = (n: number) => n.toLocaleString("en-US");
/** A small share keeps a decimal: 0.4%, not 0%. */
export const share = (part: number, whole: number) => (whole === 0 ? "0%" : `${((part / whole) * 100).toFixed(part && part / whole < 0.1 ? 1 : 0)}%`);
export const duration = (ms: number) => (ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`);
export const day = (t: number | string) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const moment = (t: number | string) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export function ago(t: number | string | null): string {
  if (t === null) return "never";
  const minutes = Math.floor((Date.now() - new Date(t).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1_440)} days ago`;
}

export function inTime(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** An operation as people read it: shopping_fashion is "Shopping fashion". */
export const toolLabel = (tool: string) => {
  const text = tool.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};
