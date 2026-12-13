import { describe, expect, it } from 'vitest';
import { openWants, withWants } from '@/ActivitySpace/work/strategy/initiative/memberWants';

describe('withWants', () => {
  it('adds what was ticked at the end and takes out what was cleared', () => {
    expect(withWants(['a', 'b'], new Map([['c', true], ['a', false]]))).toEqual(['b', 'c']);
  });
  it('lists a ticked one once when the database already shows it', () => {
    expect(withWants(['a'], new Map([['a', true]]))).toEqual(['a']);
  });
});

describe('openWants', () => {
  it('keeps the ticks still being written when an earlier one is read back', () => {
    const wants = new Map([['a', true], ['b', true], ['c', false]]);
    expect([...openWants(['a', 'c'], wants)]).toEqual([['b', true], ['c', false]]);
  });
  it('is the same map while nothing is met', () => {
    const wants = new Map([['a', true]]);
    expect(openWants([], wants)).toBe(wants);
  });
});
