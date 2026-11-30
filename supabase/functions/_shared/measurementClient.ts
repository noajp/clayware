import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// The service-role client the measurement bookkeeping writes with —
// the caller's own client cannot (run_events has no insert path but
// the code's). Built the callerNotify way, and kept in its own module
// for the same reason callerNotify is one: clayware-mcp/tools.ts is
// loaded by the web test suite, which cannot follow a runtime https
// import, so the client factory lives beside the entry point that
// uses it and the host receives the built client by injection.
// Absent when the function is not configured with the key, in which
// case measurement calls answer honestly instead of half-working.
export function measurementAdmin(): SupabaseClient | null {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
