/** What every chart shares: the theme's colors, quiet axes and grid, readable numbers. */

import type { ApexOptions } from "apexcharts";

const cssVar = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export const ink = () => ({
  text: cssVar("--color-text-tertiary", "#52525b"),
  strong: cssVar("--color-text-primary", "#18181b"),
  grid: cssVar("--color-border-secondary", "#e4e4e7"),
  surface: cssVar("--color-bg-primary", "#ffffff"),
});

export function baseOptions(theme: "light" | "dark"): ApexOptions {
  const c = ink();
  return {
    chart: { toolbar: { show: false }, zoom: { enabled: false }, fontFamily: "inherit", foreColor: c.text, animations: { enabled: false }, parentHeightOffset: 0, background: "transparent" },
    theme: { mode: theme },
    grid: { borderColor: c.grid, strokeDashArray: 4, xaxis: { lines: { show: false } }, padding: { left: 8, right: 8 } },
    dataLabels: { enabled: false },
    fill: { opacity: 1 },
    legend: { position: "top", horizontalAlign: "left", fontSize: "13px", labels: { colors: c.text }, markers: { size: 5 }, itemMargin: { horizontal: 8, vertical: 2 } },
    tooltip: { theme, style: { fontSize: "13px" } },
    xaxis: { axisBorder: { show: false }, axisTicks: { show: false }, tooltip: { enabled: false }, labels: { style: { fontSize: "12px" } } },
    states: { active: { filter: { type: "none" } } },
  };
}
