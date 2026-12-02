import { describe, expect, it } from 'vitest';
import { artifactTabOf } from '@/Function/files/filesRoute';

// What is shared with part of a Space has no tab of its own: it is listed in
// the Space's, and a window tab saved before opens there instead of on nothing.
describe('artifactTabOf', () => {
  it('lists a partly shared folder in the Space tab', () => {
    expect(artifactTabOf('domain')).toBe('space');
    expect(artifactTabOf('space')).toBe('space');
  });
  it('keeps an Object’s and one’s own apart', () => {
    expect(artifactTabOf('object')).toBe('object');
    expect(artifactTabOf('my')).toBe('my');
  });
  it('falls back to the Space tab', () => {
    expect(artifactTabOf(undefined)).toBe('space');
    expect(artifactTabOf('nowhere')).toBe('space');
  });
});
