-- What a signed-in person may do, the keys they made, and what they asked for (src/accounts).

create table person (
  user_id text not null primary key references "user" ("id") on delete cascade,
  -- The name in usage, rate limits and telemetry: u- and 8 characters, never an email.
  client_name text not null unique,
  role text not null default 'user' check (role in ('user', 'admin')),
  -- Tool names joined by "+"; null: every tool of the role.
  tools text,
  -- USD a UTC day; null: PERSON_DAILY_BUDGET_USD.
  cap_usd real,
  blocked integer not null default 0,
  created_at integer not null,
  last_seen_at integer not null
);

create table api_key (
  id text not null primary key,
  user_id text not null references person (user_id) on delete cascade,
  label text not null,
  -- SHA-256 of the key: the key itself is shown once and never stored.
  hash text not null unique,
  start text not null,
  created_at integer not null,
  last_used_at integer,
  unique (user_id, label)
);

create table top_up (
  id text not null primary key,
  user_id text not null references person (user_id) on delete cascade,
  -- The daily budget asked for.
  budget_usd real not null,
  note text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused')),
  created_at integer not null,
  decided_at integer
);
create index top_up_user on top_up (user_id, created_at);
-- One open request a person: asking again replaces nothing, it is refused.
create unique index top_up_pending on top_up (user_id) where status = 'pending';
