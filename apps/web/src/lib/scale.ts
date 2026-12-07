/** The axis top: the first round step that clears `max`; each divides by four into round labels. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 6, 8, 10].find((s) => s * power >= max) ?? 10;
  return Number((step * power).toPrecision(2));
}
