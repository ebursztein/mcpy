/** The website's API (apps/server/src/site), typed. Every failure is an ApiError with the server's own message. */

export interface Me {
  client: string;
  name: string;
  email: string;
  image?: string;
  accounts: string[];
  role: "user" | "admin";
  approved: boolean;
  emails: boolean;
  tools: string[];
  /** call_fee_usd: what each call takes from the budget before any paid source (0: none). */
  budget: { cap_usd: number; spent_usd: number; resets_in_seconds: number; paused: boolean; everyone_paused: boolean; call_fee_usd: number };
  mcp_url: string;
}

export interface Group {
  key: string;
  calls: number;
  paid_calls: number;
  cache_hits: number;
  errors: number;
  cost_usd: number;
  /** Per-call fees, apart from what paid sources cost. */
  fee_usd: number;
  avg_ms: number;
}
export interface Cell {
  bar: string;
  part: string;
  calls: number;
  cost_usd: number;
}
export type Totals = Group & { cache_hit_rate: number; max_ms: number };
export interface Analytics {
  since: string;
  totals: Totals;
  today: Totals;
  by_time_tool: Cell[];
  by_tool: Group[];
  top_sites: Group[];
  by_key: Group[];
}

export interface CallRow {
  time: string;
  client: string;
  key_label?: string;
  call_id: string;
  tool: string;
  query?: string;
  domain?: string;
  store?: string;
  status: string;
  error?: string;
  error_detail?: string;
  cache_hit: boolean;
  duration_ms: number;
  cost_usd: number;
}
export interface LogPage {
  calls: CallRow[];
  more: boolean;
  next_before?: number;
}

export interface ApiKey {
  id: string;
  label: string;
  start: string;
  created_at: number;
  last_used_at: number | null;
  cap_usd: number | null;
  admin: boolean;
  spent_usd: number | null;
  /** In the kept history, 30 days. */
  calls: number;
  cost_usd: number;
}
export interface ServerKey {
  client: string;
  label: string;
  admin: boolean;
  cap_usd: number | null;
  moved: boolean;
}
export interface App {
  client_id: string;
  name: string | null;
  connected_at: string;
  last_token_at: string | null;
}
export interface TopUp {
  id: string;
  client: string;
  budget_usd: number;
  note: string;
  status: "pending" | "approved" | "refused";
  created_at: number;
  decided_at: number | null;
}
export interface AdminPerson {
  client: string;
  name: string;
  email: string;
  image?: string;
  accounts: string[];
  role: "user" | "admin";
  admin_by_config: boolean;
  /** An app's own user: no one signs in as it. */
  is_app: boolean;
  own_tools: string[] | null;
  own_cap_usd: number | null;
  cap_usd: number;
  spent_usd: number;
  under_ceiling: boolean;
  blocked: boolean;
  approved: boolean;
  created_at: number;
  last_seen_at: number;
}
export interface People {
  people: AdminPerson[];
  total: number;
  page_size: number;
  everyone: { spent_usd: number; cap_usd: number };
  default_cap_usd: number;
  tools: Record<"user" | "admin", string[]>;
  configured_clients: string[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(path, { method, credentials: "same-origin", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const data = (await response.json().catch(() => undefined)) as { error?: { message?: string; details?: string[] } | string; message?: string } | undefined;
  if (response.ok) return data as T;
  const error = data?.error;
  const message = typeof error === "object" ? [error.message, ...(error.details ?? [])].filter(Boolean).join(": ") : (data?.message ?? `HTTP ${response.status}`);
  throw new ApiError(response.status, message || `HTTP ${response.status}`);
}

type Query = Record<string, string | number | boolean | undefined>;
const query = (q: Query) => {
  const set = Object.entries(q).filter(([, v]) => v !== undefined && v !== "" && v !== false);
  return set.length ? `?${new URLSearchParams(set.map(([k, v]) => [k, String(v)]))}` : "";
};

export const api = {
  config: () => call<{ providers: string[] }>("/api/site/config", "GET"),
  me: () => call<Me>("/api/site/me", "GET"),
  analytics: (q: { days: number; client?: string; key_label?: string }) => call<Analytics>(`/api/site/analytics${query(q)}`, "GET"),
  log: (q: Query) => call<LogPage>(`/api/site/log${query(q)}`, "GET"),
  keys: () => call<{ keys: ApiKey[] }>("/api/site/keys", "GET"),
  createKey: (key: { label: string; cap_usd: number | null; admin: boolean }) => call<{ key: string; id: string }>("/api/site/keys", "POST", key),
  changeKey: (id: string, cap_usd: number | null) => call<unknown>(`/api/site/keys/${encodeURIComponent(id)}`, "PATCH", { cap_usd }),
  splitKey: (id: string) => call<{ label: string; client: string }>(`/api/site/admin/keys/${encodeURIComponent(id)}/split`, "POST", {}),
  revokeKey: (id: string) => call<unknown>(`/api/site/keys/${encodeURIComponent(id)}`, "DELETE"),
  apps: () => call<{ apps: App[] }>("/api/site/apps", "GET"),
  disconnect: (id: string) => call<unknown>(`/api/site/apps/${encodeURIComponent(id)}`, "DELETE"),
  topups: () => call<{ topups: TopUp[] }>("/api/site/topups", "GET"),
  askTopUp: (budget_usd: number, note: string) => call<unknown>("/api/site/topups", "POST", { budget_usd, note }),
  people: (q: { page?: number; search?: string } = {}) => call<People>(`/api/site/admin/people${query(q)}`, "GET"),
  changePerson: (client: string, change: { role?: string; tools?: string[] | null; cap_usd?: number | null; blocked?: boolean; approved?: true }) => call<unknown>(`/api/site/admin/people/${encodeURIComponent(client)}`, "PATCH", change),
  serverKeys: () => call<{ keys: ServerKey[] }>("/api/site/admin/server-keys", "GET"),
  moveServerKeys: () => call<{ moved: string[] }>("/api/site/admin/server-keys/move", "POST", {}),
  allTopUps: () => call<{ topups: TopUp[] }>("/api/site/admin/topups", "GET"),
  decideTopUp: (id: string, status: "approved" | "refused", budget_usd?: number) => call<unknown>(`/api/site/admin/topups/${encodeURIComponent(id)}`, "POST", { status, ...(budget_usd === undefined ? {} : { budget_usd }) }),
};

/** Sign-in and the MCP consent page (Better Auth, /api/auth). */
export const auth = {
  /** Where to go to sign in. `oauthQuery`: the MCP app's request this sign-in is for. */
  start: (provider: string, callbackURL: string, oauthQuery?: string) =>
    call<{ url: string }>("/api/auth/sign-in/social", "POST", { provider, callbackURL, errorCallbackURL: "/sign-in", ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }),
  signOut: () => call<unknown>("/api/auth/sign-out", "POST", {}),
  app: (clientId: string) => call<{ client_name?: string; client_uri?: string }>(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, "GET"),
  consent: (accept: boolean, oauthQuery: string) => call<{ url: string }>("/api/auth/oauth2/consent", "POST", { accept, oauth_query: oauthQuery }),
};
