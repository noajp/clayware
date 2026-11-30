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
      expect(formToIntake(intakeToForm(intake), fields, intake)).toEqual(intake);
    }
  });

  it('keeps what the form cannot show when saved untouched, so the check still reports it', () => {
    const odd = readDefinition({
      types: def.types,
      intakes: [
        { key: 'gone_type', type: 'citizen', columns: { name: 'Name' }, row_key: ['name'] },
        { key: 'gone_field', type: 'resident', columns: { name: 'Name', fullname: 'Full' }, row_key: ['fullname'] },
        { key: 'odd_reads', reads: 'File', type: 'resident', columns: { name: 'Name' } },
        { key: 'odd_trigger', reads: 'file', type: 'resident', columns: { name: '氏名' }, trigger: { on: 'Mail', from: 'a.example.jp' } },
        { key: 'empty_key', type: 'resident', columns: { name: 'Name' }, row_key: [] },
        { key: 'unread_key', type: 'resident', columns: { name: 'Name' }, row_key: ['born'] },
        { key: 'mixed_key', type: 'resident', columns: { name: 'Name' }, row_key: ['name', 'born'] },
      ],
    });
    for (const intake of odd.intakes) {
      const type = odd.types.find((x) => x.key === intake.type);
      const saved = formToIntake({ ...intakeToForm(intake), label: 'Renamed' }, type?.fields ?? [], intake);
      expect(saved).toEqual({ ...intake, label: 'Renamed' });
    }
    const before = definitionErrors(odd).length;
    expect(before).toBeGreaterThanOrEqual(7);
  });

  it('drops a field from row_key once its column is emptied', () => {
    const intake: IntakeDef = { key: 'export', type: 'resident', columns: { name: 'Name', born: 'Born' }, row_key: ['name', 'born'] };
    const form = { ...intakeToForm(intake), columns: { name: 'Name', born: ' ' } };
    expect(formToIntake(form, fields, intake)).toEqual({ key: 'export', type: 'resident', columns: { name: 'Name' }, row_key: ['name'] });
  });

  it('unticks the only field that told rows apart once its column is emptied', () => {
    const intake: IntakeDef = { key: 'export', type: 'resident', columns: { name: 'Name', born: 'Born' }, row_key: ['born'] };
    const form = { ...intakeToForm(intake), columns: { name: 'Name', born: '' } };
    expect(formToIntake(form, fields, intake).row_key).toBeUndefined();
  });

  it('replaces a stored value the vessel does not know once the person picks a choice', () => {
    const intake: IntakeDef = { key: 'odd', reads: 'File', type: 'resident', columns: { name: '氏名' }, trigger: { on: 'Mail', from: 'a.example.jp' } };
    const form = intakeToForm(intake);
    expect(form.reads).toBe('File');
    expect(form.start).toBe('Mail');
    const saved = formToIntake({ ...form, reads: 'rows', start: 'none' }, fields, intake);
    expect(saved.reads).toBeUndefined();
    expect(saved.trigger).toBeUndefined();
  });

  it('writes only what the type has once the type is changed', () => {
    const intake: IntakeDef = { key: 'x', type: 'citizen', columns: { name: 'Name', other: 'O' } };
    const saved = formToIntake({ ...intakeToForm(intake), type: 'resident' }, fields, intake);
    expect(saved.columns).toEqual({ name: 'Name' });
  });

  it('leaves out empty values and fields it does not read', () => {
    const form = { ...intakeToForm(null, 'resident'), key: ' bank ', columns: { name: ' Name ', born: '  ', gone: 'Old' }, currency: 'eur' };
    expect(formToIntake(form, fields)).toEqual({ key: 'bank', type: 'resident', columns: { name: 'Name' }, currency: 'EUR' });
  });

  it('keeps rows apart only by fields it reads, and never for a file', () => {
    const form = { ...intakeToForm(def.intakes[1]), rowKey: ['name', 'born'] };
    expect(formToIntake(form, fields, def.intakes[1]).row_key).toEqual(['name']);
    expect(formToIntake({ ...form, reads: 'file' }, fields, def.intakes[1]).row_key).toBeUndefined();
  });

  it('writes only the trigger of the kind chosen', () => {
    const base = def.intakes[0];
    const form = intakeToForm(base);
    expect(formToIntake({ ...form, start: 'webhook' }, fields, base).trigger).toEqual({ on: 'webhook' });
    expect(formToIntake({ ...form, start: 'none' }, fields, base).trigger).toBeUndefined();
    expect(formToIntake({ ...form, start: 'schedule', cron: '0 9 * * 1', url: 'https://example.com/a.csv' }, fields, base).trigger)
      .toEqual({ on: 'schedule', cron: '0 9 * * 1', url: 'https://example.com/a.csv' });
  });

  it('hands minutes that are not a number to the check', () => {
    const intake = formToIntake({ ...intakeToForm(def.intakes[0]), every: 'often' }, fields, def.intakes[0]);
    expect(intake.trigger?.every).toBe(0);
    const errors = definitionErrors(withIntake(def, 'certificate', intake));
    expect(errors.some((g) => g.message.includes('looks for mail every'))).toBe(true);
  });

  it('replaces an intake in its place, adds a new one at the end, and removes one', () => {
    const added: IntakeDef = { key: 'bank', type: 'resident', columns: { name: 'Name' } };
    expect(withIntake(def, null, added).intakes.map((i) => i.key)).toEqual(['certificate', 'export', 'bank']);
    expect(withIntake(def, 'certificate', { ...added, key: 'certificate' }).intakes.map((i) => i.key)).toEqual(['certificate', 'export']);
    expect(withoutIntake(def, 'certificate').intakes.map((i) => i.key)).toEqual(['export']);
    const twice = { ...def, intakes: [...def.intakes, def.intakes[0]] };
    expect(withoutIntake(twice, 'certificate').intakes.map((i) => i.key)).toEqual(['export', 'certificate']);
  });
});
