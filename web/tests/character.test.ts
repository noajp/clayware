import { describe, expect, it } from 'vitest';
import { CHARACTER_SHAPES, characterIcon, characterOf, characterOfJob, randomCharacter } from '@/AIP/ai/character';
import { parseItemIcon } from '@/Function/shared/itemIcon/itemIconValue';

describe("an Agent's character", () => {
  it('reads back every shape it wrote, and nothing else', () => {
    for (const shape of CHARACTER_SHAPES) expect(characterOf(characterIcon(shape))).toBe(shape);
    for (const icon of [null, '', 'face:', 'face:cube', 'face:toString', 'lucide:cat', '😀']) expect(characterOf(icon)).toBeNull();
  });
  it('is no icon to a screen that does not draw characters', () => {
    expect(parseItemIcon(characterIcon('cat'))).toBeNull();
  });
  it('gives each ready-made Agent one of its own, and the hexagon none', () => {
    const jobs = ['researcher', 'organizer', 'listener', 'writer', 'analyst'].map(characterOfJob);
    expect(new Set(jobs).size).toBe(5);
    expect(jobs).not.toContain(null);
    for (const job of ['clay', null, 'toString']) expect(characterOfJob(job)).toBeNull();
  });
  it('draws by lot only what it can show, in a colour', () => {
    for (const r of [0, 0.5, 0.999]) {
      const { icon, color } = randomCharacter(() => r);
      expect(characterOf(icon)).not.toBeNull();
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
