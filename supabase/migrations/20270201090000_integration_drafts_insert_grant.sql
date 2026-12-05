-- P-03 follow-up (PROPOSED — not yet applied): the missing INSERT
-- privilege on integration_drafts.
--
-- The G4 migration (20261126090000) created the RLS insert policy for
-- integration_drafts (a Space member may insert a draft born
-- 'drafting' with created_by = themselves) but never granted the
-- table privilege that must accompany it — every other table in this
-- schema carries its grants explicitly in its own migration (e.g.
-- deployment_grants: 'grant select, insert, delete ... to
-- authenticated'). SELECT and UPDATE privileges exist in production;
-- INSERT does not, so no client — the web's createDraft included —
-- can insert a draft: PostgREST answers 42501 "permission denied
-- for table integration_drafts".
--
-- This grants exactly the privilege the existing policy was written
-- for. The policy remains the constraint: members only, own
-- created_by, born 'drafting'.

grant insert on public.integration_drafts to authenticated;
