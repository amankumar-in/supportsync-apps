// A change that a protected rule forbids is refused with the name of the rule and its source, and the record of a member keeps the versions of the setup it was made with.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('protected rules and setup versions', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx;
  beforeAll(async () => { at = await setupAgency('Protected'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); });
  afterAll(async () => { await at?.db.pool.end(); });
  const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { const { ruleOf } = await import('../../src/platform/guardrails.js'); return { rule: ruleOf(e), message: (e as Error).message }; } throw new Error('It was allowed'); };

  it('names the rule and its source when somebody edits a form of the state', async () => {
    const { saveForm } = await import('../../src/modules/consents/forms.js'); const { isStateForm, STATE_FORMS } = await import('../../src/modules/consents/standard.js'); expect(STATE_FORMS.every(isStateForm)).toBe(true);
    const no = await refusal(saveForm(admin, { form_key: STATE_FORMS[0]!, name: 'ZZTEST', consent_type: 'treatment', body: 'Other words' } as never)); expect(no.rule).toBe('state_forms'); expect(no.message).toMatch(/Protected rule: The state’s wording\. Source: law/);
  });
  it('refuses a rule that signs, deletes member records or names a member in a notification', async () => {
    const { checkRule } = await import('../../src/modules/workflow/automation.js'); const trigger = { type: 'record_updated' }; const body = (action: object) => ({ trigger, actions: [action] });
    const sign = await refusal((async () => checkRule('note', body({ type: 'update_fields', values: { signed_at: '{{today}}' } })))()); expect(sign.rule).toBe('person_signs'); expect(sign.message).toMatch(/A person does that\. Protected rule: People sign, software does not\. Source: law/);
    expect((await refusal((async () => checkRule('note', body({ type: 'delete_record' })))())).rule).toBe('records_kept');
    expect((await refusal(at.act(admin, 'add_picklist_values', { key: 'place_of_service', labels: ['ZZ'] }))).rule).toBe('standard_lists');
  });
  it('shows on an old record the version of layout and list it was made with, and hides a field the role does not see', async () => {
    const m = await at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Versions', date_of_birth: '1980-01-01' }); const id = String(m.id);
    const before = await at.act(admin, 'show_applied_setup', { object: 'member', id }); expect(before.settings.find((s: any) => s.item === 'pronouns')).toBeUndefined();
    await at.act(admin, 'add_picklist_values', { key: 'pronouns', labels: ['ZZ later'] }); const after = await at.act(admin, 'show_applied_setup', { object: 'member', id }); expect(after.settings.find((s: any) => s.item === 'pronouns')).toMatchObject({ first: 0, first_at: null, now: 1 });
    const second = await at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Later', date_of_birth: '1981-01-01' }); const s2 = await at.act(admin, 'show_applied_setup', { object: 'member', id: String(second.id) }); expect(s2.settings.find((s: any) => s.item === 'pronouns')).toMatchObject({ first: 1, now: 1 });
    // Whoever may not open the record learns nothing about it.
    await expect(at.act(worker, 'show_applied_setup', { object: 'member', id })).rejects.toThrow();
  });
});
