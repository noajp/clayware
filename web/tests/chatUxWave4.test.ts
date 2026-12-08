import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  dequeueMessage, enqueueMessage, forkKeptMessages, MAX_QUEUED_MESSAGES, removeQueuedAt,
} from '@/AIP/ai/copilotQueue';
import { CHAT_EFFORT_OPTIONS, CHAT_MODEL_OPTIONS, DEFAULT_CHAT_EFFORT, DEFAULT_CHAT_MODEL } from '@/AIP/ai/claySettings';
import { computeChatMeter } from '@/AIP/ai/chatMeter';
import {
  addComposerRef, applyComposerTrigger, decideComposerKey, detectComposerTrigger, MAX_COMPOSER_REFS,
} from '@/AIP/ai/composerTriggers';
import { latestMessageStepIdx, LIVE_ACTIVE_POLL_MS, LIVE_FALLBACK_POLL_MS, nextPollDelayMs } from '@/AIP/ai/copilotLiveSync';
import { createdOf } from '@/AIP/ai/copilotSteps';
import { toKeptMessages, type CopilotMessage } from '@/AIP/ai/useClaywareCopilot';

const serverCreatedMod = await import(new URL('../../supabase/functions/_shared/createdEntities.ts', import.meta.url).pathname);
const sessionMod = await import(new URL('../../supabase/functions/_shared/copilotSession.ts', import.meta.url).pathname);
const attachMod = await import(new URL('../../supabase/functions/_shared/attachments.ts', import.meta.url).pathname);

describe('Wave 4.4 chat-ux', () => {
  describe('CUX-04 client message queue (up to 5)', () => {
    it('enqueues up to 5 items, removes by index, and dequeues FIFO', () => {
      let q = enqueueMessage([], 'first', 1);
      q = enqueueMessage(q, 'second', 2);
      q = enqueueMessage(q, 'third', 3);
      q = enqueueMessage(q, 'fourth', 4);
      q = enqueueMessage(q, 'fifth', 5);
      q = enqueueMessage(q, 'sixth', 6);
      expect(q).toHaveLength(MAX_QUEUED_MESSAGES);
      expect(q.map((x) => x.text)).toEqual(['first', 'second', 'third', 'fourth', 'fifth']);

      q = removeQueuedAt(q, 1);
      expect(q.map((x) => x.text)).toEqual(['first', 'third', 'fourth', 'fifth']);

      const popped = dequeueMessage(q);
      expect(popped.next?.text).toBe('first');
      expect(popped.rest.map((x) => x.text)).toEqual(['third', 'fourth', 'fifth']);
    });
  });

  describe('CUX-09 forkKeptMessages', () => {
    it('trims messages, strips run-bound cards & runId/actionId, and expires pending approvals', () => {
      const msgs: CopilotMessage[] = [
        { role: 'user', content: 'q1' },
        {
          role: 'assistant',
          content: 'a1',
          approvals: [{
            calls: [],
            inputHash: 'h1',
            status: 'pending',
            runId: 'r1',
            actionId: 'a1',
          }],
          questions: [{ ticketId: 't1' }],
          connections: [{ names: ['Slack'], waitingFor: 'post' }],
          credentials: [{ requestId: 'c1', label: 'API', waitingFor: 'w' }],
          sources: [{ url: 'https://example.com', host: 'example.com', title: 'Ex' }],
        },
        { role: 'user', content: 'q2' },
      ];
      const forked = forkKeptMessages(msgs, 1);
      expect(forked).toHaveLength(2);
      expect(forked[1].questions).toBeUndefined();
      expect(forked[1].connections).toBeUndefined();
      expect(forked[1].credentials).toBeUndefined();
      expect(forked[1].sources).toHaveLength(1);
      expect(forked[1].approvals?.[0].status).toBe('expired');
      expect(forked[1].approvals?.[0].runId).toBeUndefined();
      expect(forked[1].approvals?.[0].actionId).toBeUndefined();
    });
  });

  describe('CUX-10 model & effort settings', () => {
    it('exposes the 3 Anthropic models and 3 effort levels with sane defaults', () => {
      expect(CHAT_MODEL_OPTIONS.map((m) => m.id)).toEqual([
        'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5',
      ]);
      expect(CHAT_EFFORT_OPTIONS.map((e) => e.id)).toEqual(['low', 'medium', 'high']);
      expect(DEFAULT_CHAT_MODEL).toBe('claude-sonnet-5-5');
      expect(DEFAULT_CHAT_EFFORT).toBe('medium');
    });
  });

  describe('CUX-11 context & cost meter', () => {
    it('stays hidden at 0 tokens and flags warning at >= 80% of compactAt', () => {
      expect(computeChatMeter(undefined).visible).toBe(false);
      expect(computeChatMeter({ contextTokens: 0 }).visible).toBe(false);

      const normal = computeChatMeter({ contextTokens: 50_000, compactAt: 150_000, costUsd: 0.025 });
      expect(normal.visible).toBe(true);
      expect(normal.warning).toBe(false);
      expect(normal.tokensLabel).toBe('50k / 150k');
      expect(normal.costLabel).toBe('$0.03');

      const warn = computeChatMeter({ contextTokens: 125_000, compactAt: 150_000, compacted: true });
      expect(warn.warning).toBe(true);
      expect(warn.compacted).toBe(true);
    });
  });

  describe('CUX-12 / CUX-13 composer triggers & refs', () => {
    it('detects /harness and @mention safely, ignoring IME composition and email addresses', () => {
      expect(detectComposerTrigger('/rev', 4, true)).toBeNull();
      expect(detectComposerTrigger('a@b.com', 7, false)).toBeNull();
      expect(detectComposerTrigger('/rev', 4, false)).toEqual({ kind: 'slash', query: 'rev', start: 0, end: 4 });
      expect(detectComposerTrigger('check @Q4', 9, false)).toEqual({ kind: 'mention', query: 'Q4', start: 6, end: 9 });

      const applied = applyComposerTrigger('check @Q4 plan', { kind: 'mention', query: 'Q4', start: 6, end: 9 }, '');
      expect(applied.text).toBe('check  plan');

      let refs = addComposerRef([], { kind: 'strategy', id: 's1', title: 'Q4' });
      refs = addComposerRef(refs, { kind: 'strategy', id: 's1', title: 'Q4' });
      expect(refs).toHaveLength(1);
      for (let i = 0; i < 12; i++) {
        refs = addComposerRef(refs, { kind: 'element', id: `e${i}`, title: `E${i}` });
      }
      expect(refs).toHaveLength(MAX_COMPOSER_REFS);
    });
  });

  describe('CUX-14 sources & CUX-17 attachment fileId persistence', () => {
    it('preserves sources, refs, and attachment fileId in toKeptMessages and resumedAssistantMessage', () => {
      const m = sessionMod.resumedAssistantMessage({
        text: 'Answer',
        sources: Array.from({ length: 15 }, (_, i) => ({ url: `https://ex.com/${i}`, host: 'ex.com', title: `T${i}` })),
      });
      expect(m.sources).toHaveLength(12);

      const kept = toKeptMessages([
        {
          role: 'user',
          content: 'read pdf',
          attachments: [{ name: 'a.pdf', mediaType: 'application/pdf', data: 'BASE64', fileId: 'file_01XYZ' }],
          refs: [{ kind: 'harness', id: 'h1', title: 'Review' }],
        },
        {
          role: 'assistant',
          content: 'ok',
          sources: [{ url: 'https://example.com', host: 'example.com', title: 'Example' }],
        },
      ]);
      expect(kept[0].attachments).toEqual([{ name: 'a.pdf', mediaType: 'application/pdf', fileId: 'file_01XYZ' }]);
      expect(kept[0].refs).toEqual([{ kind: 'harness', id: 'h1', title: 'Review' }]);
      expect(kept[1].sources).toEqual([{ url: 'https://example.com', host: 'example.com', title: 'Example' }]);

      // Re-sending a PDF attachment with persisted fileId works without re-uploading base64
      const blocks = attachMod.requestContent({
        role: 'user',
        content: 'retry',
        attachments: [{ name: 'a.pdf', mediaType: 'application/pdf', fileId: 'file_01XYZ' }],
      });
      expect(blocks[0]).toEqual({ type: 'document', title: 'a.pdf', source: { type: 'file', file_id: 'file_01XYZ' } });
    });
  });

  describe('CUX-16 created file cards', () => {
    it('extracts kind:file on server and parses it on client', () => {
      const serverFiles = serverCreatedMod.createdOf('saveGeneratedFile', {
        id: 'f1', name: 'report.xlsx', size: 24576, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ownerKind: 'element', ownerId: 'e1',
      });
      expect(serverFiles).toEqual([{
        kind: 'file', id: 'f1', title: 'report.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 24576, ownerKind: 'element', ownerId: 'e1',
      }]);
      const clientParsed = createdOf({ created: serverFiles });
      expect(clientParsed).toEqual(serverFiles);
    });
  });

  describe('CUX-18 search_ai_sessions migration', () => {
    it('uses to_regclass guard and security invoker', () => {
      const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20270303090000_search_ai_sessions.sql'), 'utf8');
      expect(sql).toContain("to_regclass('public.ai_sessions')");
      expect(sql).toContain('security invoker');
      expect(sql).toContain('search_ai_sessions');
    });
  });

  describe('CUX-19 keyboard decisions', () => {
    it('stops on Esc while streaming, recalls last on ArrowUp when empty, and ignores IME', () => {
      expect(decideComposerKey({ key: 'Escape', isComposing: true }, { streaming: true, input: '', selectionStart: 0 })).toBe('noop');
      expect(decideComposerKey({ key: 'Escape' }, { streaming: true, input: '', selectionStart: 0 })).toBe('stop');
      expect(decideComposerKey({ key: 'Escape' }, { streaming: false, input: '', selectionStart: 0 })).toBe('noop');
      expect(decideComposerKey({ key: 'ArrowUp' }, { streaming: false, input: '', selectionStart: 0 })).toBe('recall_last');
      expect(decideComposerKey({ key: 'ArrowUp' }, { streaming: false, input: 'abc', selectionStart: 0 })).toBe('noop');
    });
  });

  describe('CUX-21 live sync helpers', () => {
    it('relaxes poll delay to 5s when Realtime is connected and finds latest message step idx', () => {
      expect(nextPollDelayMs(true)).toBe(LIVE_FALLBACK_POLL_MS);
      expect(nextPollDelayMs(false)).toBe(LIVE_ACTIVE_POLL_MS);
      expect(latestMessageStepIdx([
        { idx: 1, type: 'message' },
        { idx: 2, type: 'reply' },
        { idx: 5, type: 'message' },
        { idx: 6, type: 'action' },
      ])).toBe(5);
    });
  });
});
