import { describe, expect, it } from 'vitest';
import { attachKind, toolVerb } from '@/AIP/ai/copilotFiles';

describe('AI attachments', () => {
  it('reads PDF, Markdown and text — by type, or by name when the browser leaves it untyped', () => {
    expect(attachKind('plan.pdf', 'application/pdf')).toBe('pdf');
    expect(attachKind('PLAN.PDF', '')).toBe('pdf');
    expect(attachKind('notes.md', '')).toBe('text');
    expect(attachKind('notes.markdown', 'text/markdown')).toBe('text');
    expect(attachKind('log.txt', 'text/plain')).toBe('text');
    expect(attachKind('deck.pptx', 'application/vnd.ms-powerpoint')).toBe('office');
    expect(attachKind('photo.png', 'image/png')).toBe('image');
    expect(attachKind('scan.JPG', '')).toBe('image');
    expect(attachKind('sales.csv', 'text/csv')).toBe('text');
    expect(attachKind('book.xlsx', '')).toBe('office');
    expect(attachKind('movie.mp4', 'video/mp4')).toBeNull();
    expect(attachKind('old.doc', 'application/msword')).toBeNull();
  });
});

describe('AI step wording', () => {
  it('names what a tool call does', () => {
    expect(toolVerb('listElements')).toBe('Reading');
    expect(toolVerb('deleteObject')).toBe('Deleting');
    expect(toolVerb('bulkDeleteElements')).toBe('Deleting');
    expect(toolVerb('createElement')).toBe('Creating');
    expect(toolVerb('updateElement')).toBe('Updating');
    expect(toolVerb('strategy', { action: 'list' })).toBe('Reading');
    expect(toolVerb('strategy', { action: 'deleteStrategy' })).toBe('Deleting');
  });
});
