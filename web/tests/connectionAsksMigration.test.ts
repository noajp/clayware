import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// P-04: the connection-ask record. These are source-level guards: the
// shape the production catch-up will apply, pinned here the way the
// repo pins every migration. The grants matter most — G4's drafting
// migration declared an insert policy but forgot the table GRANT, and
// drafting silently never started in production; this migration
// states every privilege it relies on, in the file that creates the
// table, and these tests keep it that way.

const sql = readFileSync(new URL('../../supabase/migrations/20270202090000_connection_asks.sql', import.meta.url), 'utf8');

describe('20270202090000 connection asks migration', () => {
  it('is guarded for a safe re-apply', () => {
    expect(sql).toContain("to_regclass('public.activity_spaces')");
    expect(sql).toContain("to_regclass('public.integrations')");
    expect(sql).toContain("to_regprocedure('public.is_activity_space_member(uuid)')");
    expect(sql).toContain("to_regprocedure('public.is_activity_space_owner(uuid)')");
    expect(sql).toContain('create table if not exists public.connection_asks');
  });

  it('the record carries the ask and nothing else — no value, no secret', () => {
    const block = sql.slice(sql.indexOf('create table if not exists public.connection_asks'), sql.indexOf('create index if not exists connection_asks_space_idx'));
    expect(block).toContain('activity_space_id uuid not null references public.activity_spaces(id) on delete cascade');
    expect(block).toContain('name_key text not null');
    expect(block).toContain('integration_id uuid references public.integrations(id) on delete set null');
    expect(block).toContain("need_kind text not null check (need_kind in ('missing', 'reauth'))");
    expect(block).toContain('waiting_for text not null');
    expect(block).toContain("entry text not null check (entry in ('external', 'panel', 'conversation'))");
    expect(block).toContain("status text not null default 'pending' check (status in ('pending', 'dismissed', 'expired'))");
    expect(block).toContain("expires_at timestamptz not null default now() + interval '30 days'");
    expect(block).not.toMatch(/\bsecret\b/);
    expect(block).not.toMatch(/password/);
  });

  it('one open ask per (Space, folded name)', () => {
    expect(sql).toContain('create unique index if not exists connection_asks_open_idx');
    expect(sql).toContain("on public.connection_asks (activity_space_id, name_key) where status = 'pending'");
  });

  it('browsers read members’ asks and write nothing directly', () => {
    expect(sql).toContain('revoke all on table public.connection_asks from public, anon, authenticated');
    expect(sql).toContain('grant select on table public.connection_asks to authenticated');
    expect(sql).toContain('using (public.is_activity_space_member(activity_space_id))');
    // The G4 lesson: no write grant hides behind the RLS policies —
    // every write is the service role's or the dismiss RPC's.
    expect(sql).not.toContain('grant insert on table public.connection_asks');
    expect(sql).not.toContain('grant update on table public.connection_asks');
    expect(sql).not.toContain('grant delete on table public.connection_asks');
  });

  it('dismissal is an owner-checked security-definer RPC, granted explicitly', () => {
    expect(sql).toContain('create or replace function public.dismiss_connection_ask(p_ask_id uuid)');
    expect(sql).toContain('security definer');
    expect(sql).toContain('public.is_activity_space_owner(v_ask.activity_space_id)');
    expect(sql).toContain("errcode = '42501'");
    expect(sql).toContain("set status = 'dismissed'");
    expect(sql).toContain('revoke all on function public.dismiss_connection_ask(uuid) from public, anon, authenticated');
    expect(sql).toContain('grant execute on function public.dismiss_connection_ask(uuid) to authenticated');
  });
});
