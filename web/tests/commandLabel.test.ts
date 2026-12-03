import { describe, expect, it } from 'vitest';
import { commandLabel } from '@/AIP/connectors/commandLabel';

describe('commandLabel', () => {
  const gmail = { name: 'Gmail', preset: 'gmail' };
  it('reads a command’s name in words, without the service it is on', () => {
    expect(commandLabel('gmail_modify_labels', gmail)).toBe('Modify labels');
    expect(commandLabel('listIssues', { name: 'Linear', preset: 'linear' })).toBe('List issues');
    expect(commandLabel('GET /v1/orders', { name: 'Shop', preset: null })).toBe('GET v1 orders');
  });
  it('keeps a name that is only the service’s', () => {
    expect(commandLabel('gmail', gmail)).toBe('Gmail');
    expect(commandLabel('___', gmail)).toBe('___');
  });
});
