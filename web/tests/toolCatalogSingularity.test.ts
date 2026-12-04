import { describe, expect, it } from 'vitest';
import { INTEGRATION_PRESETS } from '@/AIP/connectors/catalog';
import { canonicalJson } from '@/AIP/connectors/draftModel';

const presets = await import(new URL('../../supabase/functions/_shared/connectorPresets.ts', import.meta.url).pathname);
const mcpToolsMod = await import(new URL('../../supabase/functions/clayware-mcp/tools.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);

// P-17 (benchmark J6, the #7 rule): a tool or a preset defined twice
// is a definition that can be poisoned once and trusted twice. The
// tool definitions themselves already have one home — the _shared
// *_TOOLS modules, projected to the internal catalog, to REST and to
// MCP from the same objects. What still exists twice is the tables
// around them, kept in step by hand. These pins turn that hand-keeping
// into a failing test:
//
//  - the connector presets live in the web catalog (presentation) and
//    in _shared/connectorPresets.ts (row building). Names were already
//    pinned (connectorNeeds.test.ts) and sign-in providers agreed
//    (oauthProviders.test.ts); the fields a row is born with — kind,
//    endpoint, auth, description, the bundled manifest — were pinned
//    nowhere, and drifted silently if they drifted at all.
//  - the MCP host's IDEMPOTENT / OVERWRITES sets classify catalog
//    tools by name for client hints. A stale name, or a read landing
//    in either set, was previously visible only as a wrong hint.

describe('the connector preset twins (web catalog / server presets)', () => {
  const server = presets.CONNECTOR_PRESETS as { id: string; name: string; icon: string | null; kind: string; endpoint: string | null; auth: string; description: string; manifest?: unknown }[];

  it('cover the same presets', () => {
    expect(server.map((p) => p.id).sort()).toEqual(INTEGRATION_PRESETS.map((p) => p.id).sort());
  });

  it('agree on everything a connection row is born with', () => {
    const webById = new Map(INTEGRATION_PRESETS.map((p) => [p.id, p]));
    for (const s of server) {
      const w = webById.get(s.id)!;
      expect(w.name, s.id).toBe(s.name);
      expect(w.icon, s.id).toBe(s.icon);
      expect(w.kind, s.id).toBe(s.kind);
      expect(w.endpoint, s.id).toBe(s.endpoint);
      expect(w.auth, s.id).toBe(s.auth);
      expect(w.description, s.id).toBe(s.description);
      // A bundled manifest on either side must be the same manifest.
      const webManifest = (w as { bundledManifest?: unknown }).bundledManifest;
      if (s.manifest === undefined && webManifest === undefined) continue;
      expect(canonicalJson(s.manifest ?? null), s.id).toBe(canonicalJson(webManifest ?? null));
    }
  });
});

describe('the MCP annotation sets against the catalog they annotate', () => {
  const offered = mcpToolsMod.mcpTools() as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean } }[];
  const effects = new Map((external.agentToolDefs() as { name: string; effect: string }[]).map((t) => [t.name, t.effect]));

  it('name only tools the MCP host actually offers', () => {
    const names = new Set(offered.map((t) => t.name));
    for (const n of [...mcpToolsMod.IDEMPOTENT, ...mcpToolsMod.OVERWRITES]) {
      expect(names.has(n), n).toBe(true);
    }
  });

  it('never classify a read as an overwrite or a non-idempotent write', () => {
    for (const n of mcpToolsMod.OVERWRITES) expect(effects.get(n), n).not.toBe('read');
    for (const n of mcpToolsMod.IDEMPOTENT) expect(effects.get(n), n).not.toBe('read');
    for (const t of offered) {
      if (t.annotations.readOnlyHint) {
        expect(t.annotations.destructiveHint, t.name).toBe(false);
        expect(t.annotations.idempotentHint, t.name).toBe(true);
      }
    }
  });

  it('mark every delete-effect tool destructive', () => {
    const byName = new Map(offered.map((t) => [t.name, t]));
    for (const [name, effect] of effects) {
      if (effect === 'delete') expect(byName.get(name)?.annotations.destructiveHint, name).toBe(true);
    }
  });
});
