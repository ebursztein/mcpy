/** The three forms the analytics page uses: stacked bars over time, vertical bars, and a donut. */

import type { ApexOptions } from "apexcharts";
import Chart from "react-apexcharts";
import { niceMax } from "../lib/scale";
import { useTheme } from "../lib/theme";
import { baseOptions, ink } from "./base";

type Format = (n: number) => string;

export interface Series {
  name: string;
  color: string;
  data: number[];
}

/** A category axis shows at most this many labels, so they never overlap. */
const MAX_TICKS = 8;

export function StackedBars({ categories, labels, series, format, axis = format, height = 300 }: { categories: string[]; labels: string[]; series: Series[]; format: Format; axis?: Format; height?: number }) {
  const theme = useTheme();
  const every = Math.max(1, Math.ceil(categories.length / MAX_TICKS));
  const base = baseOptions(theme);
  const top = niceMax(Math.max(0, ...categories.map((_, i) => series.reduce((sum, s) => sum + (s.data[i] ?? 0), 0))));
  const options: ApexOptions = {
    ...base,
    chart: { ...base.chart, type: "bar", stacked: true },
    colors: series.map((s) => s.color),
    plotOptions: { bar: { columnWidth: categories.length > 12 ? "70%" : "40%", borderRadius: 4, borderRadiusApplication: "end", borderRadiusWhenStacked: "last" } },
    // The surface shows between segments, so neighboring shades stay apart.
    stroke: { show: true, width: 2, colors: [ink().surface] },
    legend: { ...base.legend, show: series.length > 1, showForSingleSeries: false },
    xaxis: { ...base.xaxis, categories: labels, labels: { ...base.xaxis?.labels, rotate: 0, hideOverlappingLabels: false, formatter: (v: string) => (labels.indexOf(v) % every === 0 ? v : "") } },
    yaxis: { labels: { formatter: axis, style: { fontSize: "12px" } }, tickAmount: 4, min: 0, max: top },
    tooltip: { ...base.tooltip, shared: true, intersect: false, x: { formatter: (_v: number, o?: { dataPointIndex: number }) => labels[o?.dataPointIndex ?? 0] ?? "" }, y: { formatter: (v: number) => (v ? format(v) : "") } },
  };
  return <Chart key={theme} type="bar" height={height} options={options} series={series.map(({ name, data }) => ({ name, data }))} />;
}

export function Bars({ categories, values, name, color, format, height = 300, horizontal = false }: { categories: string[]; values: number[]; name: string; color: string; format: Format; height?: number; horizontal?: boolean }) {
  const theme = useTheme();
  const base = baseOptions(theme);
  const max = Math.max(0, ...values);
  const valueLabels = { formatter: (v: number | string) => format(Number(v)), style: { fontSize: "12px" } };
  const options: ApexOptions = {
    ...base,
    chart: { ...base.chart, type: "bar" },
    colors: [color],
    plotOptions: { bar: { horizontal, columnWidth: categories.length > 4 ? "55%" : "25%", barHeight: "45%", borderRadius: 4, borderRadiusApplication: "end", dataLabels: { position: "top" } } },
    dataLabels: { enabled: true, formatter: (v) => format(Number(v)), style: { fontSize: "12px", fontWeight: 500, colors: [ink().text] }, ...(horizontal ? { offsetX: 34 } : { offsetY: -20 }) },
    legend: { show: false },
    xaxis: {
      ...base.xaxis,
      categories,
      // Room for the value past the longest bar.
      ...(horizontal ? { max: max * 1.3 } : {}),
      labels: horizontal ? { show: false } : { ...base.xaxis?.labels, rotate: -40, rotateAlways: categories.length > 5, trim: true, maxHeight: 110, hideOverlappingLabels: false },
    },
    yaxis: horizontal ? { labels: { style: { fontSize: "12px" }, maxWidth: 120 } } : { labels: valueLabels, tickAmount: 4, min: 0, max: niceMax(max * 1.08) },
    grid: { ...base.grid, ...(horizontal ? { yaxis: { lines: { show: false } }, padding: { left: 8, right: 48 } } : {}) },
    tooltip: { ...base.tooltip, y: { formatter: format } },
  };
  return <Chart key={theme} type="bar" height={height} options={options} series={[{ name, data: values }]} />;
}

export function Donut({ slices, format, total, height = 240 }: { slices: { name: string; value: number; color: string }[]; format: Format; total: string; height?: number }) {
  const theme = useTheme();
  const base = baseOptions(theme);
  const c = ink();
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const options: ApexOptions = {
    ...base,
    chart: { ...base.chart, type: "donut" },
    labels: slices.map((s) => s.name),
    colors: slices.map((s) => s.color),
    stroke: { width: 2, colors: [c.surface] },
    legend: { ...base.legend, position: "bottom", horizontalAlign: "center", formatter: (name, o?: { seriesIndex: number }) => `${name} ${Math.round(((slices[o?.seriesIndex ?? 0]?.value ?? 0) / (sum || 1)) * 100)}%` },
    plotOptions: { pie: { expandOnClick: false, donut: { size: "68%", labels: { show: true, name: { offsetY: 18, fontSize: "12px" }, value: { offsetY: -14, fontSize: "20px", fontWeight: 600, color: c.strong, formatter: (v: string) => format(Number(v)) }, total: { show: true, showAlways: true, label: total, color: c.text, formatter: () => format(sum) } } } } },
    tooltip: { ...base.tooltip, y: { formatter: format } },
  };
  return <Chart key={theme} type="donut" height={height} options={options} series={slices.map((s) => s.value)} />;
}
