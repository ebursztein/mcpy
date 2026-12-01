-- New people wait for an admin's approval; whoever is here already is approved.
alter table person add column approved_at integer;
update person set approved_at = created_at;

-- A key's own daily cap (USD; null: only its person's), whether it acts as an admin (when its person
-- is one), and whether it was moved here from MCPY_CLIENTS.
alter table api_key add column cap_usd real;
alter table api_key add column admin integer not null default 0;
-- Tool names joined by "+" (null: every tool of its person).
alter table api_key add column tools text;
alter table api_key add column moved integer not null default 0;
-- A revoked moved key stays, so that MCPY_CLIENTS, which may still hold it, cannot let it back in.
alter table api_key add column revoked_at integer;
