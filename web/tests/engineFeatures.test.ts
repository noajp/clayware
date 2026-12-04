import { describe, expect, it } from 'vitest';

const ef = await import(new URL('../../supabase/functions/_shared/engineFeatures.ts', import.meta.url).pathname);

describe('engineFeatures (EVO-04)', () => {
  it('resolves stable vs canary defaults and treats unknown channel as stable', () => {
    const stable = ef.resolveEngineFeatures('stable');
    expect(stable.channel).toBe('stable');
    expect(stable.features.chat_request_v2).toBe(true);
    expect(stable.features.chat_compaction).toBe(false);

    const canary = ef.resolveEngineFeatures('canary');
    expect(canary.channel).toBe('canary');
    expect(canary.features.chat_compaction).toBe(true);
    expect(canary.features.run_code_execution).toBe(true);

    expect(ef.resolveEngineFeatures('weird-value').channel).toBe('stable');
  });

  it('always honors an existing per-run snapshot so flags never flip mid-run', () => {
    const snap = { channel: 'canary' as const, features: { chat_compaction: false, custom_flag: true } };
    const resolved = ef.resolveEngineFeatures('stable', snap);
    expect(resolved).toEqual(snap);
  });

  it('forbids mid-run 400 fallback for features with leavesArtifact=true', () => {
    expect(ef.canFallbackFeature('cache_diagnostics')).toBe(true);
    expect(ef.canFallbackFeature('chat_progress_notes')).toBe(true);
    expect(ef.canFallbackFeature('chat_compaction')).toBe(false);
    expect(ef.canFallbackFeature('run_code_execution')).toBe(false);
    expect(ef.canFallbackFeature('mid_conversation_tool_changes')).toBe(false);
  });

  it('classifies beta/parameter 400 rejections without touching balance/key/thinking errors', () => {
    expect(ef.isFeatureRejection('400 Unexpected value(s) `foo-2026-01-01` for the `anthropic-beta` header')).toBe(true);
    expect(ef.isFeatureRejection('400 {"type":"invalid_request_error","message":"Extra inputs are not permitted"}')).toBe(true);
    expect(ef.isFeatureRejection('400 Your credit balance is too low')).toBe(false);
    expect(ef.isFeatureRejection('400 thinking block is bound to a different conversation')).toBe(false);
    expect(ef.isFeatureRejection('401 invalid x-api-key')).toBe(false);
  });
});
