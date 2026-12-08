-- Background Generator — Supabase (Postgres) schema.
-- Run in the Supabase SQL editor. Passwords are PBKDF2 hashes, never plain text.
-- Rules: subscribers are ALWAYS unlimited (daily limit = NULL for them);
-- daily credit refreshes once per Dhaka day; a personal daily limit is
-- stored per user and never falls back to the global limit until removed.
create table if not exists users (
  id text primary key,
  name text not null,
  email text unique not null,
  salt text not null,
  hash text not null,
  credits integer not null default 100,
  personal_limit integer, -- NULL = no personal limit; set => applies every day
  used_today integer not null default 0,
  used_date text,
  last_daily_credit_date text,
  is_admin boolean not null default false,
  plan text not null default 'free', -- free | weekly | monthly | yearly | lifetime
  plan_expires timestamptz, -- NULL for lifetime
  created_at timestamptz not null default now()
);
create table if not exists designs (
  seed text primary key,
  width integer not null,
  height integer not null,
  category_id integer,
  ratio text,
  user_id text references users(id),
  created_at timestamptz not null default now(),
  unique (width, height)
);
create table if not exists settings (
  id integer primary key default 1,
  daily_limit integer not null default 20, -- global FREE daily limit only
  free_daily_credits integer not null default 100, -- free plan daily credit
  allow_admin_change boolean not null default true,
  prices jsonb not null default '{"weekly":199,"monthly":499,"yearly":4999,"lifetime":9999}'::jsonb,
  plans jsonb not null default '{"weekly":{"price":199,"dailyCredits":50},"monthly":{"price":499,"dailyCredits":100},"yearly":{"price":4999,"dailyCredits":200},"lifetime":{"price":9999,"dailyCredits":500}}'::jsonb
);
insert into settings (id) values (1) on conflict (id) do nothing;
