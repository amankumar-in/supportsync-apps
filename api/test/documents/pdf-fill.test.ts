import { PDFDocument, PDFTextField } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { applyTransform, buildSampleForm, checkMapping, fillForm, inspectForm, looksLikeSignature, SAMPLE_MAPPING, sealPdf, textToPdfWithAnchors, type FilledField, type MapRow } from '../../src/modules/documents/pdf.js';

const TODAY = '2026-12-20';
const member = (over: Record<string, unknown> = {}) => ({
  first_name: 'ZZTEST Alex', last_name: 'Rivera', date_of_birth: '1980-01-15', cin: '90000005A', phone: '8055551234', street: '12 ZZTEST Lane', unit: 'Apt 3', city: 'Santa Maria', zip: '93454-1234',
  email: 'zztest.alex@example.test', ok_email: true, no_fixed_address: false, interpreter_needed: true, ...over,
});
const data = (over: Record<string, unknown> = {}) => ({ today: TODAY, agency: { name: 'ZZTEST Community Care', npi: '1234567893' }, member: member(over) });
const byControl = (fields: FilledField[]) => Object.fromEntries(fields.map((f) => [f.control, f]));

async function read(bytes: Uint8Array) {
  const controls = await inspectForm(bytes);
  return Object.fromEntries(controls.map((c) => [c.name, c.preset]));
}

describe('filling a PDF form from a mapping', () => {
  it('reads the controls the publisher put on the form', async () => {
    const controls = await inspectForm(await buildSampleForm());
    expect(controls).toHaveLength(17);
    expect(controls.find((c) => c.name === 'Group12')).toMatchObject({ type: 'radio', options: ['Routine', 'Urgent'], preset: 'Urgent' });
    expect(controls.find((c) => c.name === 'Check14')).toMatchObject({ type: 'checkbox', preset: false });
  });

  it('writes mapped values with their formats and reads them back', async () => {
    const { bytes, fields } = await fillForm({ blank: await buildSampleForm(), mapping: SAMPLE_MAPPING, data: data(), today: TODAY });
    const values = await read(bytes);
    expect(values.Text1).toBe('12/20/2026');
    expect(values.Text2).toBe('ZZTEST Alex');
    expect(values.Text4).toBe('01/15/1980');
    expect(values.Text5).toBe('90000005A');
    expect(values.Text6).toBe('(805) 555-1234');
    expect(values.Text7).toBe('12 ZZTEST Lane Apt 3');
    expect(values.Text8).toBe('93454');
    expect(values.Text9).toBe('zztest.alex@example.test');
    expect(values.Text11).toBe('1234567893');
    expect(values.Check13).toBe(true);
    expect(byControl(fields).Text2).toMatchObject({ status: 'filled', value: 'ZZTEST Alex' });
  });

  it('leaves a box blank when its "leave blank when" rule applies, even though a value exists', async () => {
    const { bytes, fields } = await fillForm({ blank: await buildSampleForm(), mapping: SAMPLE_MAPPING, data: data({ no_fixed_address: true, ok_email: false }), today: TODAY });
    const values = await read(bytes);
    expect(values.Text7 ?? '').toBe('');
    expect(values.Text8 ?? '').toBe('');
    expect(values.Text9 ?? '').toBe('');
    const result = byControl(fields);
    expect(result.Text7).toMatchObject({ status: 'blank', value: null });
    expect(result.Text7!.reason).toMatch(/Left blank on purpose/);
    expect(result.Text9!.reason).toMatch(/not member\.ok_email/);
    // Boxes without a rule are still filled.
    expect(values.Text2).toBe('ZZTEST Alex');
  });

  it('reports a missing fact and an invalid value instead of writing something wrong', async () => {
    const { bytes, fields } = await fillForm({ blank: await buildSampleForm(), mapping: SAMPLE_MAPPING, data: { ...data({ cin: '123', phone: '' }), agency: { name: 'ZZTEST', npi: '1234567890' } }, today: TODAY });
    const result = byControl(fields);
    expect(result.Text5).toMatchObject({ status: 'blank' });
    expect(result.Text5!.reason).toMatch(/Invalid value.*9 letters and digits/);
    expect(result.Text6!.reason).toMatch(/Missing: not recorded/);
    expect(result.Text11!.reason).toMatch(/valid 10-digit NPI/);
    const values = await read(bytes);
    expect(values.Text5 ?? '').toBe('');
  });

  it('never writes a signature or the date beside it, whatever the data holds', async () => {
    const sneaky: MapRow[] = SAMPLE_MAPPING.map((row) => (row.control === 'Text16' ? { ...row, rule: 'mapped', source: 'member.first_name' } : row));
    const { bytes, fields } = await fillForm({ blank: await buildSampleForm(), mapping: sneaky, data: data(), today: TODAY, staffEntries: { Text16: { value: 'Forged Name', by: 'u1', at: TODAY } } });
    const values = await read(bytes);
    expect(values.Text16 ?? '').toBe('');
    expect(values.Text17 ?? '').toBe('');
    expect(byControl(fields).Text16).toMatchObject({ status: 'left_for_person', value: null });
    expect(byControl(fields).Text17).toMatchObject({ status: 'left_for_person' });
  });

  it('refuses a mapping that maps a signature, and one with an unknown format or no source', () => {
    expect(() => checkMapping([{ control: 'Text16', label: 'Signature of staff member', rule: 'mapped', source: 'staff.name' }])).toThrow(/never fills/);
    expect(() => checkMapping([{ control: 'Sig1', label: 'Member initials', rule: 'mapped', source: 'member.first_name' }])).toThrow(/never fills/);
    expect(() => checkMapping([{ control: 'Text1', rule: 'mapped' }])).toThrow(/Source field is required/);
    expect(() => checkMapping([{ control: 'Text1', rule: 'mapped', source: 'a.b', transform: 'rot13' }])).toThrow(/not a known format/);
    expect(() => checkMapping([{ control: 'Text1', rule: 'mapped', source: 'a.b', blank_when: 'a ==' }])).toThrow(/Row 1 \(Text1\): The “Leave blank when” rule is invalid/);
    expect(() => checkMapping([{ control: 'Text1', rule: 'mapped', source: 'a.b' }, { control: 'Text1', rule: 'never_fill' }])).toThrow(/twice/);
    expect(checkMapping(SAMPLE_MAPPING)).toHaveLength(17);
  });

  it('knows a signature label from words that merely contain "sign"', () => {
    expect(looksLikeSignature({ control: 'Text16', label: 'Signature/Credentials:' }, 'text')).toBe(true);
    expect(looksLikeSignature({ control: 'Text17', label: 'Date signed' }, 'text')).toBe(true);
    expect(looksLikeSignature({ control: 'Text3', label: 'Assigned care manager' }, 'text')).toBe(false);
    expect(looksLikeSignature({ control: 'Text4', label: 'Designated contact' }, 'text')).toBe(false);
    expect(looksLikeSignature({ control: 'anything', label: 'x' }, 'signature')).toBe(true);
  });

  it('ticks an attestation box only when a named reviewer attested, never from the data', async () => {
    const blank = await buildSampleForm();
    const without = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: { ...data(), member: { ...member(), not_enrolled_elsewhere: true } }, today: TODAY });
    expect((await read(without.bytes)).Check14).toBe(false);
    expect(byControl(without.fields).Check14).toMatchObject({ status: 'needs_attestation' });
    const withIt = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY, attestations: { Check14: { by: 'user-1', at: '2026-12-20T18:00:00Z' } } });
    expect((await read(withIt.bytes)).Check14).toBe(true);
    // A box that reads like a promise is treated as an attestation even if someone mapped it to data.
    const mapped: MapRow[] = SAMPLE_MAPPING.map((row) => (row.control === 'Check14' ? { ...row, rule: 'mapped', source: 'member.interpreter_needed', transform: 'tick' } : row));
    expect((await read((await fillForm({ blank, mapping: mapped, data: data(), today: TODAY })).bytes)).Check14).toBe(false);
  });

  it('clears a choice the publisher pre-selected when nobody has chosen, and takes a person’s entry when they have', async () => {
    const blank = await buildSampleForm();
    const none = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY });
    expect((await read(none.bytes)).Group12).toBeNull();
    expect(byControl(none.fields).Group12!.reason).toMatch(/already chosen here; it was cleared/);
    const chosen = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY, staffEntries: { Group12: { value: 'routine', by: 'u1', at: TODAY }, Text15: { value: 'ZZTEST reason', by: 'u1', at: TODAY } } });
    const values = await read(chosen.bytes);
    expect(values.Group12).toBe('Routine');
    expect(values.Text15).toBe('ZZTEST reason');
    const bad = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY, staffEntries: { Group12: { value: 'Whenever', by: 'u1', at: TODAY } } });
    expect(byControl(bad.fields).Group12!.reason).toMatch(/not one of the choices printed on the form/);
  });

  it('fails the whole fill when the mapping names a control the form does not have', async () => {
    await expect(fillForm({ blank: await buildSampleForm(), mapping: [...SAMPLE_MAPPING, { control: 'Text99', rule: 'mapped', source: 'member.first_name' }], data: data(), today: TODAY })).rejects.toThrow(/Field “Text99” isn’t on this form/);
  });

  it('gives the same field values for the same facts', async () => {
    const blank = await buildSampleForm();
    const a = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY });
    const b = await fillForm({ blank, mapping: SAMPLE_MAPPING, data: data(), today: TODAY });
    expect(await read(a.bytes)).toEqual(await read(b.bytes));
    expect(a.fields).toEqual(b.fields);
  });

  it('locks the boxes when the form is finished', async () => {
    const { bytes } = await fillForm({ blank: await buildSampleForm(), mapping: SAMPLE_MAPPING, data: data(), today: TODAY, flatten: true });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  it('respects the length a text box allows', async () => {
    const doc = await PDFDocument.load(await buildSampleForm());
    (doc.getForm().getField('Text2') as PDFTextField).setMaxLength(5);
    const { fields } = await fillForm({ blank: await doc.save(), mapping: SAMPLE_MAPPING, data: data(), today: TODAY });
    expect(byControl(fields).Text2!.reason).toMatch(/longer than the 5 characters/);
  });

  it('formats values the way forms expect', () => {
    expect(applyTransform('2026-03-09', 'mmddyyyy')).toEqual({ value: '03/09/2026' });
    expect(applyTransform('soon', 'mmddyyyy')).toHaveProperty('problem');
    expect(applyTransform('1 (805) 555-1234', 'phone')).toEqual({ value: '(805) 555-1234' });
    expect(applyTransform('555-1234', 'phone')).toHaveProperty('problem');
    expect(applyTransform('93454-1234', 'zip5')).toEqual({ value: '93454' });
    expect(applyTransform('9000 0005-a', 'cin9')).toEqual({ value: '90000005A' });
    expect(applyTransform('1234567893', 'npi10')).toEqual({ value: '1234567893' });
    expect(applyTransform('1234567890', 'npi10')).toHaveProperty('problem');
    expect(applyTransform('12.5', 'int')).toHaveProperty('problem');
    expect(applyTransform('  two   words ', 'text')).toEqual({ value: 'two words' });
  });
});

describe('sealing a signed document', () => {
  it('draws signature lines for each signer and adds a certificate page', async () => {
    const { bytes, anchors } = await textToPdfWithAnchors({ title: 'ZZTEST consent', body: '# Consent\n\nI agree.\n- one\n- two', agencyName: 'ZZTEST Community Care', signatureLines: ['ZZTEST Alex Rivera (Member)', 'ZZTEST Staff (Staff)'] });
    expect(anchors).toHaveLength(2);
    for (const anchor of anchors) for (const box of [anchor.signature, anchor.date]) expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1 && box.y + box.h <= 1).toBe(true);
    const before = (await PDFDocument.load(bytes)).getPageCount();
    const sealed = await sealPdf(bytes, [
      { type: 'signature', page: anchors[0]!.page, ...anchors[0]!.signature, value: 'ZZTEST Alex Rivera', caption: 'Signed electronically by ZZTEST Alex Rivera' },
      { type: 'date', page: anchors[0]!.page, ...anchors[0]!.date, value: '12/20/2026' },
      { type: 'checkbox', page: 1, x: 0.1, y: 0.5, w: 0.02, h: 0.02, value: 'true' },
      { type: 'text', page: 99, x: 0.1, y: 0.1, w: 0.2, h: 0.02, value: 'ignored: no such page' },
    ], {
      agencyName: 'ZZTEST Community Care', requestNumber: 'SIG-000001', title: 'ZZTEST consent', documentHash: 'a'.repeat(64), createdBy: 'ZZTEST Staff', createdAt: 'Dec 20, 2026', completedAt: 'Dec 20, 2026', timezone: 'America/Los_Angeles',
      signers: [{ name: 'ZZTEST Alex Rivera', role: 'Member', method: 'Typed their name', signedAt: 'Dec 20, 2026', ip: '203.0.113.5', identity: 'Private link', status: 'Signed' }],
      events: Array.from({ length: 90 }, (_, i) => ({ at: 'Dec 20, 2026', kind: 'Opened the document', who: 'ZZTEST Alex Rivera', hash: String(i).padStart(64, '0') })),
    });
    const doc = await PDFDocument.load(sealed);
    // The certificate runs onto a second page when the trail is long.
    expect(doc.getPageCount()).toBeGreaterThan(before + 1);
  });
});
