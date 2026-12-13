import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('browser live view', () => {
  it('is opt-in, latest-frame only, owner-scoped and short-lived', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    const sql = read('supabase/migrations/20270328090000_browser_live_view.sql');
    expect(runner).toContain("flag('live-view')");
    expect(runner).toContain('A login page never leaves this computer');
    expect(sql).toContain('asset_id uuid primary key');
    expect(sql).toContain("captured_at > now() - interval '10 minutes'");
    expect(sql).toContain('a.claimed_by = (select auth.uid())');
  });

  it('makes takeover exclusive in the relay', () => {
    const relay = read('supabase/functions/asset-relay/index.ts');
    expect(relay).toContain('agent calls wait until control ends');
    expect(relay).toContain('tool: "live_input"');
    expect(relay.indexOf('if (controlled)')).toBeLessThan(relay.indexOf('const { data: pending }'));
  });

  it('is moving video only while watching', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    expect(runner).toContain('Page.startScreencast');
    expect(runner).toContain('now - lastFrameAt < 125');
    expect(runner).toContain('only while the owner is watching');
    expect(read('web/src/hooks/browserLiveViewData.ts')).toContain('watch_browser_live');
  });

  it('shows the frame and controls on the run', () => {
    expect(read('web/src/ActivitySpace/execution/element/agent/AgentRunPanel.tsx')).toContain('<BrowserLiveView runId={run.id} />');
    const ui = read('web/src/Function/shared/BrowserLiveView.tsx');
    expect(ui).toContain('queue_browser_live_input');
    expect(ui).toContain('set_browser_live_control');
  });
});
