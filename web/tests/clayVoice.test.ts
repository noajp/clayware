import { describe, expect, it } from 'vitest';

const voice = await import(new URL('../../supabase/functions/_shared/clayVoice.ts', import.meta.url).pathname);

const { parseClayTone, claySpeakingStyle, detectRegister, effectiveTone, conversationTone } = voice;

describe('tone', () => {
  it('reads anything but casual or polite as polite', () => {
    expect(parseClayTone('casual')).toBe('casual');
    expect(parseClayTone('polite')).toBe('polite');
    expect(parseClayTone(null)).toBe('polite');
    expect(parseClayTone('rude')).toBe('polite');
  });

  it('keeps records in the usual written style whatever the tone', () => {
    expect(claySpeakingStyle('casual')).toContain('ためぐち');
    expect(claySpeakingStyle('polite')).toContain('敬語');
    for (const tone of ['casual', 'polite']) expect(claySpeakingStyle(tone)).toContain('記録に残す文章');
  });

  it('reads the register of the message the person just sent', () => {
    expect(detectRegister('おはよお')).toBe('casual');
    expect(detectRegister('おはようございます')).toBe('polite');
    expect(detectRegister('作業進んでる？')).toBe('casual');
    expect(detectRegister('残り作業は？どこまで終わってるん？')).toBe('casual');
    expect(detectRegister('やってください')).toBe('polite');
    expect(detectRegister('お願いします')).toBe('polite');
    expect(detectRegister('ありがとう')).toBe('casual');
    expect(detectRegister('ありがとうございます')).toBe('polite');
    expect(detectRegister("hey, what's the status?")).toBe('casual');
  });

  it('says nothing about register-free messages', () => {
    expect(detectRegister('はい')).toBeNull();
    expect(detectRegister('2026-12-04')).toBeNull();
    expect(detectRegister('')).toBeNull();
  });

  it('lets the message register win over the stored tone', () => {
    expect(effectiveTone('polite', 'おはよお')).toBe('casual');
    expect(effectiveTone('casual', 'お願いします')).toBe('polite');
    expect(effectiveTone('polite', 'はい')).toBe('polite');
    expect(effectiveTone('casual', 'はい')).toBe('casual');
  });
});

describe('conversationTone — no setting, read off the person', () => {
  const u = (content: string) => ({ role: 'user', content });
  const a = (content: string) => ({ role: 'assistant', content });

  it('the newest signal wins: a casual latest message overrides a polite history', () => {
    expect(conversationTone([u('お願いいたします'), a('承知しました')], 'おはよお')).toBe('casual');
  });

  it('a register-free latest message falls back to the conversation register', () => {
    expect(conversationTone([u('これをお願いします'), a('承知しました')], 'これを')).toBe('polite');
    expect(conversationTone([u('おはよお'), a('おはよー')], 'これを')).toBe('casual');
  });

  it('no signal anywhere reads as the natural register', () => {
    expect(conversationTone([], 'これを')).toBe('casual');
    expect(conversationTone([u('えぇ')])).toBe('casual');
  });
});
