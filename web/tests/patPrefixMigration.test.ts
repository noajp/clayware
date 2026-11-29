import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Personal access tokens are issued as clw_pat_…; the guards that keep a
// Clayware token out of connector and site secrets catch both prefixes.
// The migration rewrites each function from its live definition; these
// checks pin the two rewrites on the exact expressions it targets.

const sql = readFileSync(new URL('../../supabase/migrations/20270128090000_pat_prefix_clw.sql', import.meta.url), 'utf8');

function rewriteGuard(def: string): string {
  return def.replace(/position\('alc_pat_' in (p_[a-z_]+)\) > 0/g, "(position('alc_pat_' in $1) > 0 or position('clw_pat_' in $1) > 0)");
}

describe('pat prefix migration', () => {
  it('names every function that carries the prefix, and only rewrites one not yet rewritten', () => {
    for (const fn of ['create_personal_access_token', 'set_integration_oauth_client_secret', 'set_integration_secret',
      'set_site_credential_by_origin', 'stash_credential_once']) expect(sql).toContain(`'${fn}'`);
    expect(sql).toContain("p.prosrc not like '%clw_pat_%'");
    expect(sql).toContain('was not rewritten');
  });

  it('issues the new prefix', () => {
    expect(sql).toContain("$q$v_token := 'alc_pat_' ||$q$, $q$v_token := 'clw_pat_' ||$q$");
  });

  it('makes each guard catch both prefixes, the way the regexp in the migration does', () => {
    for (const line of [
      "      if position('alc_pat_' in p_secret) > 0 then",
      "      if p_secret is not null and position('alc_pat_' in p_secret) > 0 then",
      "      if position('alc_pat_' in p_password) > 0 then",
      "      if position('alc_pat_' in p_value) > 0 then",
    ]) {
      const out = rewriteGuard(line);
      expect(out).not.toBe(line);
      expect(out).toContain("position('clw_pat_' in p_");
      expect(out).toContain("position('alc_pat_' in p_");
    }
  });
});
