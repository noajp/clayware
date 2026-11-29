import { describe, expect, it } from 'vitest';

import { definitionErrors, readDefinition, type IntakeDef } from '@/Function/sustainment/definition';
import { formToIntake, intakeToForm, withIntake, withoutIntake } from '@/Function/sustainment/intakeForm';

const def = readDefinition({
  intent: 'Residents',
  types: [{ key: 'resident', kind: 'agent', fields: [
    { key: 'name', type: 'text' }, { key: 'born', type: 'date' }, { key: 'address', type: 'text' },
  ] }],
  intakes: [
    { key: 'certificate', reads: 'file', type: 'resident', columns: { name: '氏名', born: '生年月日' },
      trigger: { on: 'mail', from: 'city.example.jp', every: 30 } },
    { key: 'export', type: 'resident', columns: { name: 'Name' } },
  ],
});
const fields = def.types[0].fields;

describe('intake form', () => {
  it('reads an intake back unchanged when nothing is edited', () => {
    for (const intake of def.intakes) {
      expect(formToIntake(intakeToForm(intake), fields)).toEqual(intake);
    }
  });

  it('leaves out empty values and fields it does not read', () => {
    const form = { ...intakeToForm(null, 'resident'), key: ' bank ', columns: { name: ' Name ', born: '  ', gone: 'Old' }, currency: 'eur' };
    expect(formToIntake(form, fields)).toEqual({ key: 'bank', type: 'resident', columns: { name: 'Name' }, currency: 'EUR' });
  });

  it('keeps rows apart only by fields it reads, and never for a file', () => {
    const form = { ...intakeToForm(def.intakes[1]), rowKey: ['name', 'born'] };
    expect(formToIntake(form, fields).row_key).toEqual(['name']);
    expect(formToIntake({ ...form, reads: 'file' }, fields).row_key).toBeUndefined();
  });

  it('writes only the trigger of the kind chosen', () => {
    const form = intakeToForm(def.intakes[0]);
    expect(formToIntake({ ...form, start: 'webhook' }, fields).trigger).toEqual({ on: 'webhook' });
    expect(formToIntake({ ...form, start: 'none' }, fields).trigger).toBeUndefined();
    expect(formToIntake({ ...form, start: 'schedule', cron: '0 9 * * 1', url: 'https://example.com/a.csv' }, fields).trigger)
      .toEqual({ on: 'schedule', cron: '0 9 * * 1', url: 'https://example.com/a.csv' });
  });

  it('hands minutes that are not a number to the check', () => {
    const intake = formToIntake({ ...intakeToForm(def.intakes[0]), every: 'often' }, fields);
    expect(intake.trigger?.every).toBe(0);
    const errors = definitionErrors(withIntake(def, 'certificate', intake));
    expect(errors.some((g) => g.message.includes('looks for mail every'))).toBe(true);
  });

  it('replaces an intake in its place, adds a new one at the end, and removes one', () => {
    const added: IntakeDef = { key: 'bank', type: 'resident', columns: { name: 'Name' } };
    expect(withIntake(def, null, added).intakes.map((i) => i.key)).toEqual(['certificate', 'export', 'bank']);
    expect(withIntake(def, 'certificate', { ...added, key: 'certificate' }).intakes.map((i) => i.key)).toEqual(['certificate', 'export']);
    expect(withoutIntake(def, 'certificate').intakes.map((i) => i.key)).toEqual(['export']);
  });
});
