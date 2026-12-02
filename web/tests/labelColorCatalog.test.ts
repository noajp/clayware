import { describe, expect, it } from 'vitest';
import { hydrateLabelColors, labelColor, LABEL_PALETTE, setLabelColorLocal, spaceLabelNames } from '@/Function/shared/labelColor';

const hex = (key: string) => LABEL_PALETTE.find((p) => p.key === key)!.hex;

describe('label colours of a Space', () => {
  it('gives each Space its own picked colours, whichever is open', () => {
    hydrateLabelColors('space-ja', { 採用: 'pink', 研修: 'green' });
    hydrateLabelColors('space-en', { Hiring: 'teal' });
    expect(labelColor('採用', 'space-ja')).toBe(hex('pink'));
    expect(labelColor('研修', 'space-ja')).toBe(hex('green'));
    expect(labelColor('Hiring', 'space-en')).toBe(hex('teal'));
    // A name one Space picked a colour for keeps the other Space's own.
    expect(labelColor('採用', 'space-en')).not.toBe(hex('pink'));
  });

  it('shows a pick at once, and the settings when they are read again', () => {
    hydrateLabelColors('space-pick', { Bug: 'red' });
    setLabelColorLocal('space-pick', 'Bug', 'teal');
    expect(labelColor('Bug', 'space-pick')).toBe(hex('teal'));
    hydrateLabelColors('space-pick', { Bug: 'pink', Idea: 'grey' });
    expect(labelColor('Bug', 'space-pick')).toBe(hex('pink'));
    expect(spaceLabelNames('space-pick')).toEqual(['Bug', 'Idea']);
  });

  it('reads a Space without picks as auto colours, not as an error', () => {
    hydrateLabelColors('space-empty', null);
    expect(labelColor('Anything', 'space-empty')).toMatch(/^#[0-9a-f]{6}$/);
  });
});
