// Required, unique and read-only fields hold on every way of saving: a person's save (page, list, API, import) and a rule (SCRM-165).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('required, unique and read-only fields', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx;
  const member = (x: Record<string, unknown> = {}) => at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Person${Math.floor(performance.now() * 1000)}`, date_of_birth: '1980-01-01', ...x });
  beforeAll(async () => { at = await setupAgency('Field rules'); admin = await at.person('Avery Admin', 'agency_admin'); });
  afterAll(async () => { await at?.db.pool.end(); });

  it('refuses a missing required value and a repeated unique one, and keeps what the product fills in', async () => {
    const { resolveObject } = await import('../../src/platform/engine.js'); const def = await resolveObject(at.agency.id, 'member');
    const unique = def.fields.find((f) => f.unique && f.type === 'text' && !f.readOnly)!;
    const first = await member({ [unique.key]: '91234567A' });
    await expect(member({ [unique.key]: '91234567A' })).rejects.toThrow();
    await expect(at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST' })).rejects.toThrow(/required/);
    await expect(at.engine.updateRecord(admin, 'member', String(first.id), { last_name: '' })).rejects.toThrow(/required/);
    const filled = def.fields.find((f) => f.readOnly && ['text', 'autonumber'].includes(f.type) && first[f.key]) ?? def.fields.find((f) => f.readOnly && first[f.key])!;
    const after = await at.engine.updateRecord(admin, 'member', String(first.id), { [filled.key]: 'ZZ-CHANGED', preferred_name: 'Zed' });
    expect(after[filled.key]).toBe(first[filled.key]);
    const { lockedForRules } = await import('../../src/modules/workflow/actions.js');
    expect(await lockedForRules(at.agency.id, 'member', String(first.id), { [filled.key]: 'ZZ' })).toMatch(/The product fills it in/);
  });
});
