-- Minimal stand-ins for what the ledger migrations need.
create role authenticated; create role anon;
create schema auth; create schema alcon_internal;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.activity_spaces (id uuid primary key);
create table public.activity_space_members (activity_space_id uuid, user_id uuid, role text);
create function public.is_activity_space_member(p uuid) returns boolean language sql stable as $$ select true $$;
create table public.workers (id uuid primary key, user_id uuid, name text);
create table public.sustainments (id uuid primary key, activity_space_id uuid, name text);
create table public.sustainment_functions (id uuid primary key, activity_space_id uuid, sustainment_id uuid, name text, status text, published_at timestamptz, definition jsonb);
create table public.notifications (id bigserial primary key, recipient_id uuid, actor_name text, kind text, title text, body text, is_read boolean default false);
