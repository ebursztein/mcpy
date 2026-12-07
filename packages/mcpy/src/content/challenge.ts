/**
 * Structural markers (script names, challenge endpoints) that only appear on
 * challenge pages. Checked only on small pages, so an article that mentions
 * them cannot trigger a paid fallback.
 */
const CHALLENGE_MARKUP = [
  /\bcf-chl-|\/cdn-cgi\/challenge-platform\/|\bcf_chl_opt\b/,
  /_Incapsula_Resource/,
  /captcha-delivery\.com/,
  /\bpx-captcha\b/,
  // AWS WAF challenge page (HTTP 202 with a token script; Jofogas, 2026-11-22): its own
  // globals, not the SDK name that ordinary pages using the WAF also load.
  /\bawsWafCookieDomainList\b|\bgokuProps\s*=/,
  // Reblaze's challenge script path, and Radware ShieldSquare's validation host.
  /["'/]rbzns[_a-z]*\.js|\/rbzns\//i,
  /\bvalidate\.perfdrive\.com\b/,
];
const MARKUP_SCAN_LIMIT = 30_000;

/** Whether a small page carries a bot wall's own scripts or endpoints. */
export function hasChallengeMarkup(html: string): boolean {
  return html.length <= MARKUP_SCAN_LIMIT && CHALLENGE_MARKUP.some((re) => re.test(html));
}
