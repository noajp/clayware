import { describe, expect, it } from 'vitest';
import { aiIdForSession, chatAiId, chatsByAi, standingAiById, standingAis, type AiDefinition } from '@/AIP/ai/aiCreatorModel';
import { withSessionAi } from '@/hooks/useAiConversations';
import { patchWorkElements, unfiledRequests, workElementIds, workTree, type WorkElement } from '@/AIP/ai/aiWorkModel';
import type { ClayRequest } from '@/AIP/ai/clayRequestModel';

const ai = (id: string, extra: Partial<AiDefinition> = {}): AiDefinition => ({
  id, presetKey: null, basedOnPresetKey: null, revisionId: `${id}-r`, revision: 1,
  name: id, role: '', behavior: '', model: 'claude-sonnet-5-5', effort: 'medium',
  capabilities: {}, memoryScope: 'person', caution: 'standard', avatarUrl: null, avatarColor: null, ...extra,
});

describe('chats under each AI', () => {
  const ais = standingAis([
    ai('clay-preset', { presetKey: 'clay' }), ai('my-clay', { basedOnPresetKey: 'clay' }),
    ai('researcher', { presetKey: 'researcher' }), ai('mine'),
  ], ['clay', 'researcher']);

  it('no pick is the Clay slot, as the server runs it', () => {
    expect(aiIdForSession(null, ais)).toBe('my-clay');
  });

  it('a chat picked before a preset was edited stands under the edited version', () => {
    expect(aiIdForSession('clay-preset', ais)).toBe('my-clay');
  });

  it('each AI holds its own chats, several at once', () => {
    const by = chatsByAi([
      { id: 'a', current_ai_definition_id: 'researcher' },
      { id: 'b', current_ai_definition_id: 'researcher' },
      { id: 'c', current_ai_definition_id: null },
      { id: 'd', current_ai_definition_id: 'mine' },
    ], ais);
    expect(by.get('researcher')?.map((s) => s.id)).toEqual(['a', 'b']);
    expect(by.get('my-clay')?.map((s) => s.id)).toEqual(['c']);
    expect(by.get('mine')?.map((s) => s.id)).toEqual(['d']);
  });

  it('a pick noted on the list files the new chat under that AI at once', () => {
    // The insert reads the row back without the AI column, so the
    // listed row starts with no pick — Clay's, until the pick written
    // to the database is noted here too.
    const listed = [{ id: 'new', folder_id: null, title: '', updated_at: '', current_ai_definition_id: undefined }];
    expect(chatsByAi(listed, ais).get('my-clay')?.map((s) => s.id)).toEqual(['new']);
    const noted = withSessionAi(listed, 'new', 'mine');
    expect(chatsByAi(noted, ais).get('mine')?.map((s) => s.id)).toEqual(['new']);
    expect(chatsByAi(noted, ais).get('my-clay')).toEqual([]);
    expect(withSessionAi(noted, 'elsewhere', 'researcher')).toEqual(noted);
  });

  it('the chat on screen is with the picked AI, draft or kept', () => {
    expect(chatAiId({ sessionId: null, draftAiId: 'mine' }, ais)).toBe('mine');
    // Just sent: the listed row carries the noted pick while a fresh
    // read of the stored column is still in flight.
    expect(chatAiId({ sessionId: 'new', listedAiId: 'mine', storedAiId: null, draftAiId: 'mine' }, ais)).toBe('mine');
    // A conversation the list does not hold answers from the column.
    expect(chatAiId({ sessionId: 'x', storedAiId: 'researcher' }, ais)).toBe('researcher');
    expect(chatAiId({ sessionId: 'x' }, ais)).toBe('my-clay');
    expect(chatAiId({ sessionId: null }, [])).toBeNull();
  });
});

const request = (extra: Partial<ClayRequest>): ClayRequest => ({
  key: 'k', runId: 'r', sessionId: 's', elementId: null, asked: 'do it', at: '', lines: [],
  reply: null, waiting: [], state: 'working', updatedAt: '', ...extra,
});
const el = (id: string, parent_id: string | null = null): WorkElement => ({
  id, title: id, status: 'in_progress', status_id: null, parent_id, progress: null, object_id: null,
});

describe('work in the sidebar', () => {
  it('touches the Element a run carried out and the ones its writes made', () => {
    const r = request({
      elementId: 'e1',
      lines: [{ kind: 'wrote', tool: 'createElements', count: 1, created: [
        { kind: 'element', id: 'e2', title: 'x' }, { kind: 'object', id: 'o1', title: 'y' },
      ] }],
    });
    expect(workElementIds([r])).toEqual(['e1', 'e2']);
  });

  it('a working request with nothing filed yet still stands; an answer does not', () => {
    expect(unfiledRequests([request({})])).toHaveLength(1);
    expect(unfiledRequests([request({ state: 'done' })])).toHaveLength(0);
    expect(unfiledRequests([request({ elementId: 'e1' })])).toHaveLength(0);
  });

  it('children hang under their parent, never twice, cycles cut', () => {
    const tree = workTree(['big', 'part'], [el('big'), el('part', 'big'), el('small', 'part')]);
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].element.id).toBe('part');
    expect(tree[0].children[0].children[0].element.id).toBe('small');
    expect(workTree(['a'], [el('a'), el('b', 'a')])[0].children).toHaveLength(1);
  });

  it('a realtime ping patches the tree in place, no re-read', () => {
    const here = [el('big'), el('part', 'big')];
    const out = patchWorkElements(here, [
      { ...el('part', 'big'), status: 'done', progress: 100, description: 'more than the sidebar keeps' } as WorkElement,
      el('small', 'part'), // a new child joins under its parent
      el('elsewhere'), // a root nobody asked about stays out
    ]);
    expect(out.map((e) => e.id)).toEqual(['big', 'part', 'small']);
    expect(out[1]).toMatchObject({ status: 'done', progress: 100 });
    expect(out[1]).not.toHaveProperty('description');
    expect(patchWorkElements(out, [], ['part']).map((e) => e.id)).toEqual(['big', 'small']);
  });
});

describe('whose memory it is', () => {
  const ais = standingAis([
    ai('clay-preset', { presetKey: 'clay', name: 'Clay' }),
    ai('my-clay', { basedOnPresetKey: 'clay', name: '相棒' }),
    ai('mine', { name: '調査員' }),
  ], ['clay']);

  it('a memory kept before a preset was edited answers to the edited face', () => {
    expect(standingAiById('clay-preset', ais)?.name).toBe('相棒');
    expect(standingAiById('mine', ais)?.name).toBe('調査員');
  });

  it('no AI, or one no longer standing, is never shown as another', () => {
    expect(standingAiById(null, ais)).toBeNull();
    expect(standingAiById('archived', ais)).toBeNull();
  });
});
