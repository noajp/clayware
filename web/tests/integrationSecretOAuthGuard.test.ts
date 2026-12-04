import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The F4 / FM-06 guard's contract, pinned on the migration's text the
// way the B13 migration tests pin theirs: set_integration_secret's
// clear path (a null or empty secret) must refuse an OAuth row before
// it can delete the Vault secret — for an OAuth connection that secret
// is the sign-in's token set, and its removal belongs to the sign-in
// flow (store_integration_oauth_token) and to Disconnect, never to
// the typed-credential door. The set path's OAuth refusal and the
// personal-access-token refusal must survive the redefinition, and
// the clear itself must still be there for the rows it belongs to.

const sql = readFileSync(
  new URL("../../supabase/migrations/20270219200000_integration_secret_oauth_clear_guard.sql", import.meta.url), "utf8");

describe("set_integration_secret OAuth clear guard (F4 / FM-06)", () => {
  it("refuses the clear for an OAuth row, inside the clear branch", () => {
    const clearBranch = sql.indexOf("p_secret is null or length(p_secret) = 0");
    const guard = sql.indexOf("if v_auth = 'oauth' then", clearBranch);
    const deletion = sql.indexOf("delete from vault.secrets", clearBranch);
    expect(clearBranch).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(clearBranch);
    expect(deletion).toBeGreaterThan(guard);
    expect(sql).toContain("This connection signs in with OAuth; disconnect it to remove its credential.");
  });

  it("keeps the set path's refusals and the typed clear itself", () => {
    expect(sql).toContain("This connection signs in with OAuth; its credential cannot be entered.");
    expect(sql).toContain("position('alc_pat_' in p_secret) > 0 or position('clw_pat_' in p_secret) > 0");
    expect(sql).toContain("update public.integrations set secret_id = null, external_account = null");
    expect(sql).toContain("not public.is_activity_space_owner(v_space)");
  });
});
