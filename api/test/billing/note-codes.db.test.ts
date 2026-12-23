// What billing coded on a signed note reaches its charge and claim, and a charge can wait until the units were confirmed.
// Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('codes from the note', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  beforeAll(async () => { t = await billingAgency(url!); await import('../../src/modules/clinical/note-actions.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });
  const four = (l: any) => [l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4].filter(Boolean);
  const findings = (l: any): string[] => (l.check_results?.findings ?? []).filter((f: any) => f.level === 'hold').map((f: any) => f.code);
  const lineOf = (id: unknown) => t.read('service_line', String(id));

  it('takes the author’s diagnosis first and follows what billing codes later', async () => {
    const m = await t.member(); const { note, line } = await t.signedNote(m.member.id); expect(four(line)).toEqual(['Z59.00']);
    await t.act(t.approver, 'code_note', { note_id: note.id, diagnosis_codes: ['F32.1', 'Z59.00'], social_need_codes: ['Z59.41', 'z5900', 'Z60.2', 'Z63.0'], confirm_units: true });
    await expect.poll(async () => four(await lineOf(line!.id))).toEqual(['F32.1', 'Z59.00', 'Z59.41', 'Z60.2']);
    // The fifth code does not get lost: the claim names it.
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!; const doc = await t.claims.buildClaimDoc(t.ctx, await t.read('claim', claim.id));
    expect(JSON.stringify(doc)).toContain('Z63.0');
    // On a claim the charge stays as it is.
    await t.act(t.approver, 'code_note', { note_id: note.id, diagnosis_codes: ['F33.0'], social_need_codes: [], confirm_units: false }); await new Promise((r) => setTimeout(r, 400)); expect(four(await lineOf(line!.id))[0]).toBe('F32.1');
  });

  it('waits for the units only when the agency asks for it, and goes on by itself', async () => {
    const m = await t.member(); const free = await t.signedNote(m.member.id); expect(findings(free.line!)).not.toContain('units_not_confirmed');
    const { saveBillingSettings } = await import('../../src/modules/billing/store.js'); await saveBillingSettings(t.ctx, { confirmNoteUnits: true } as never);
    try {
      const strict = { ...t.ctx, agency: { ...t.ctx.agency, settings: { ...(t.ctx.agency as any).settings, billing: { ...((t.ctx.agency as any).settings?.billing ?? {}), confirmNoteUnits: true } } } } as typeof t.ctx; const { recheckAfterSettings } = await import('../../src/modules/billing/lines.js'); const { billingSettings } = await import('../../src/modules/billing/store.js');
      const now = billingSettings(strict); expect(await recheckAfterSettings(strict, now, now)).toBe(0); expect(await recheckAfterSettings(strict, { ...now, confirmNoteUnits: false }, now)).toBeGreaterThan(0);
      const held = await lineOf(free.line!.id); expect(held.status).toBe('held'); expect(findings(held)).toContain('units_not_confirmed');
      await t.act({ ...t.approver, agency: strict.agency } as typeof t.ctx, 'code_note', { note_id: free.note.id, diagnosis_codes: ['Z59.00'], social_need_codes: [], confirm_units: true });
      await expect.poll(async () => findings(await lineOf(free.line!.id))).not.toContain('units_not_confirmed');
    } finally { await saveBillingSettings(t.ctx, { confirmNoteUnits: false } as never); }
  });

  it('holds units typed by hand that differ from the rule until billing confirms, also on a draft claim', async () => {
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); const id = String(line!.id); const rule = Number(line!.units); expect(findings(line)).not.toContain('units_changed');
    await t.claims.correctLine(t.ctx, id, { units: rule }, 'Typed the same'); expect(findings(await lineOf(id))).not.toContain('units_changed');
    const held = await t.claims.correctLine(t.ctx, id, { units: rule + 1 }, 'Second contact'); expect(held.status).toBe('held'); expect(findings(held)).toContain('units_changed'); expect(held.hold_detail).toContain(`gives ${rule}`);
    const ok = await t.claims.acceptCheck(t.ctx, id, 'units_changed', 'Seen in the log'); expect(findings(ok)).not.toContain('units_changed'); expect(ok.status).toBe('ready'); expect(Number(ok.units)).toBe(rule + 1);
    // On a draft claim the same change stops the claim, and confirming lets it go on.
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [id] })).claims[0]!; await t.claims.correctLine(t.ctx, id, { units: rule + 2 }, 'Third contact');
    const errors = async () => ((await t.read('claim', claim.id)).scrub_results as any).errors.map((e: any) => e.code); expect(await errors()).toContain('line_held');
    await t.claims.acceptCheck(t.ctx, id, 'units_changed', 'Seen in the log'); expect(await errors()).not.toContain('line_held');
    await expect(t.claims.acceptCheck(t.ctx, id, 'possible_duplicate', 'x')).rejects.toThrow('already on a claim');
  });

  it('holds a charge when no rule of the contract gives the units', async () => {
    const { update } = await import('../../src/modules/billing/store.js'); const { recheckLine } = await import('../../src/modules/billing/lines.js'); const rule = String(t.contract.unit_rule);
    const a = await t.signedNote((await t.member()).member.id); const b = await t.signedNote((await t.member()).member.id); expect(Number(a.line!.units)).toBeGreaterThan(0);
    await update(t.ctx, 'payer_contract', String(t.contract.id), { unit_rule: null, terms_confirmed: true });
    try {
      expect(findings(await recheckLine(t.ctx, String(a.line!.id)))).toContain('unit_rule_missing');
      // Typing the units is not a confirmation; billing confirms them on the charge, or on the note.
      expect(findings(await t.claims.correctLine(t.ctx, String(a.line!.id), { units: 2 }, 'Counted by hand'))).toContain('unit_rule_missing');
      expect(findings(await t.claims.acceptCheck(t.ctx, String(a.line!.id), 'unit_rule_missing', 'Asked the plan'))).not.toContain('unit_rule_missing');
      await recheckLine(t.ctx, String(b.line!.id)); await t.act(t.approver, 'code_note', { note_id: b.note.id, diagnosis_codes: ['Z59.00'], social_need_codes: [], confirm_units: true });
      await expect.poll(async () => findings(await lineOf(b.line!.id))).not.toContain('unit_rule_missing');
    } finally { await update(t.ctx, 'payer_contract', String(t.contract.id), { unit_rule: rule, terms_confirmed: true }); }
  });

  it('names a service from the library, by its modifiers, and only for people who see billing', async () => {
    const { names } = await t.act(t.ctx, 'get_service_names', {}); expect(names).toContainEqual({ code: 'G9012', modifiers: ['U2'], name: 'ECM in person, non-clinical staff' });
    await expect(t.act({ ...t.ctx, can: () => false } as never, 'get_service_names', {})).rejects.toThrow('does not include billing');
  });
});
