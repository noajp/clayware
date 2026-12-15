import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('browser live view', () => {
  it('is on by default, latest-frame only, owner-scoped and short-lived', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    const sql = read('supabase/migrations/20270328090000_browser_live_view.sql');
    expect(runner).toContain("!flag('no-live-view')");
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
    expect(runner).toContain('now - lastFrameAt < LIVE_FRAME_EVERY_MS');
    expect(runner).toContain('only while the owner is watching');
    const hook2 = read('web/src/hooks/browserLiveViewData.ts');
    expect(hook2).toContain('watch_browser_live');
    expect(hook2).toContain("{ p_asset_id: assetId }).then(");
    expect(runner).toContain('Live video started.');
    expect(runner).toContain('Live video stopped.');
    expect(read('supabase/functions/clay/engine/execute.ts')).toContain('images never accumulate');
  });

  it('streams frames without storing them, to the owner alone', () => {
    const relay = read('supabase/functions/asset-relay/index.ts');
    const sql = read('supabase/migrations/20270331090000_browser_live_frames_off_disk.sql');
    const hook = read('web/src/hooks/browserLiveViewData.ts');
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    // The relay broadcasts each frame and writes only what the browser is on.
    expect(relay).toContain('/realtime/v1/api/broadcast');
    expect(relay).toContain('topic: `browser-live:${assetId}`');
    expect(relay).not.toMatch(/upsert\([^)]*frame_jpeg/);
    expect(relay).toContain('now - last.at >= LIVE_META_EVERY_MS');
    // The row has no picture column; only the runner's owner joins the topic.
    expect(sql).toContain('drop column if exists frame_jpeg');
    expect(sql).toContain("(select realtime.topic()) like 'browser-live:%'");
    expect(sql).toContain('a.claimed_by = (select auth.uid())');
    // The screen listens on the private channel and never asks the row for a frame.
    expect(hook).toContain('config: { private: true }');
    expect(hook).not.toContain('frame_jpeg, url');
    // A frame fits one broadcast on both ends.
    expect(runner).toContain('const LIVE_FRAME_MAX_CHARS = 240_000');
    expect(relay).toContain('const LIVE_FRAME_MAX_CHARS = 240_000');
  });

  it('asks the relay one question at a time, less often when nobody watches or it fails', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    // No timer that asks again before the last answer came back.
    expect(runner).not.toMatch(/setInterval\([^)]*syncScreencast/);
    expect(runner).toContain('const outcome = await syncScreencast();');
    // The cadence itself, taken from the runner as it is.
    const start = runner.indexOf('const LIVE_WATCHING_MS');
    const end = runner.indexOf('/** One question to the relay at a time');
    const nextLiveCheck = new Function(`${runner.slice(start, end)}; return nextLiveCheck;`)() as
      (outcome: 'watching' | 'idle' | 'failed', failures: number) => number;
    expect(nextLiveCheck('watching', 0)).toBe(2000);
    expect(nextLiveCheck('idle', 0)).toBe(5000);
    expect([1, 2, 3, 4].map((n) => nextLiveCheck('failed', n))).toEqual([5000, 10000, 20000, 40000]);
    expect(nextLiveCheck('failed', 10)).toBe(60000);
  });

  it('never hammers a small database: backoff, caches and slow polls', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    const relay = read('supabase/functions/asset-relay/index.ts');
    const hook = read('web/src/hooks/browserLiveViewData.ts');
    expect(runner).toContain('const LIVE_FRAME_EVERY_MS = 250');
    expect(runner).toContain('noteLiveFailure(); /* a failed frame pauses the stream');
    expect(runner).toContain('Math.min(liveBackoffMs * 2, 30000)');
    expect(relay).toContain('const RESOLVE_CACHE_MS = 30_000');
    expect(relay).toContain('const CALL_POLL_MS = 2000');
    expect(relay).toContain('const CONTROL_POLL_MS = 500');
    expect(hook).toContain('const SESSION_EVERY_MS = 6000');
    expect(read('supabase/functions/clay/engine/execute.ts')).not.toContain('setTimeout(r, 700)');
  });

  it('shows the frame and controls on the run', () => {
    expect(read('web/src/ActivitySpace/work/element/agent/AgentRunPanel.tsx')).toContain('<BrowserLiveView runId={run.id} />');
    const ui = read('web/src/Function/shared/BrowserLiveView.tsx');
    expect(ui).toContain('queue_browser_live_input');
    expect(ui).toContain('set_browser_live_control');
  });
});

describe('browser computer use', () => {
  it('sees, acts by coordinate, and sees again', () => {
    const tools = read('supabase/functions/clay/runnerTools.ts');
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    const execute = read('supabase/functions/clay/engine/execute.ts');
    expect(tools).toContain('name: "pc_computer"');
    expect(runner).toContain('screenshot_jpeg');
    expect(runner).toContain("input.action === 'drag'");
    expect(execute).toContain('images: [{ mimeType: "image/jpeg", data: shot }]');
  });

  it('splits the cursor for independent fields', () => {
    const runner = read('sdk/node/runner/clayware-runner.mjs');
    expect(runner).toContain('parallelType');
    expect(runner).toContain('clayCursors');
    expect(runner).toContain('interleaved DOM input');
    expect(runner).toContain(".slice(0, 12)");
  });
});

describe('live rpc', () => {
  it('keeps the client binding', () => {
    expect(read('web/src/hooks/browserLiveViewData.ts')).toContain('.call(supabase, fn, args)');
  });
});

describe('personal browser runs', () => {
  it('finds the starter accepted runner without a Space', () => {
    const execute = read('supabase/functions/clay/engine/execute.ts');
    expect(execute).toContain('A personal Element has');
    expect(execute).toContain('if (runnerQuery && run.activity_space_id)');
  });
});
