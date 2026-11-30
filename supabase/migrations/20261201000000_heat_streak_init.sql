-- Applied to the shared floww project (ref qwkosdxnppljktjxxpfl).
-- Heat Streak lives in its own schema so it never touches floww (public) or tactica.
-- Must also be listed under Data API -> Settings -> Exposed schemas.
create schema if not exists heat_streak;
grant usage on schema heat_streak to anon, authenticated, service_role;

create table heat_streak.rooms (
  code text primary key check (code ~ '^[A-Z]{4}$'),
  state jsonb not null check (octet_length(state::text) < 20000),
  updated_at timestamptz not null default now()
);

alter table heat_streak.rooms enable row level security;
revoke all on table heat_streak.rooms from anon, authenticated;
grant select, insert, update on table heat_streak.rooms to anon, authenticated;
grant all on table heat_streak.rooms to service_role;

-- shortcut: any client with the room code can rewrite the room; fine for friends, add auth + RPCs if it goes public
create policy "read rooms" on heat_streak.rooms for select to anon, authenticated using (true);
create policy "create rooms" on heat_streak.rooms for insert to anon, authenticated with check (true);
create policy "update rooms" on heat_streak.rooms for update to anon, authenticated using (true) with check (true);
