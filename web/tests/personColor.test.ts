import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { personColor } from '@/Function/shared/personColor';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
const TOKENS = new Map([...css.matchAll(/(--person-\d+):\s*(#[0-9a-f]{6})/g)].map((m) => [`var(${m[1]})`, m[2]]));

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('personColor', () => {
  it('gives a name one colour, whatever the space around it', () => {
    expect(personColor(' 佐藤 美香 ')).toBe(personColor('佐藤 美香'));
  });
  it('uses exactly the colours globals.css has', () => {
    const used = new Set(Array.from({ length: 400 }, (_, i) => personColor(`メンバー ${i}`)));
    expect([...used].sort()).toEqual([...TOKENS.keys()].sort());
  });
  it('keeps white text readable on each', () => {
    for (const hex of TOKENS.values()) expect(1.05 / (luminance(hex) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
