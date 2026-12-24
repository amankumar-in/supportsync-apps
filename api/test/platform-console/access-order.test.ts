import { describe, expect, it } from 'vitest';
import '../../src/objects/index.js';
import { MODULE_CATALOG } from '../../src/modules/platform-console/entitlements.js';
import { heldPermissions } from '../../src/modules/platform-console/holdings.js';

const lost = { entitlements: { modules: { crm: { on: false, to: '2020-01-01' } } } };
describe('one order of refusals (CONS-158) and what is never sold (CONS-157)', () => {
  it('names the off switch before the agency’s status, and the status before the package', () => {
    const code = (status: string, off: string | null) => heldPermissions({ status, settings: lost }, ['lead.create'], off).withheld.get('lead.create')?.code;
    expect([code('suspended', 'Everything is read-only for a repair.'), code('suspended', null)]).toEqual(['switched_off', 'suspended']);
    expect(code('active', null)).toBe('read_only'); expect(heldPermissions({ status: 'active', settings: lost }, ['lead.create'], null).withheld.get('lead.create')?.message).toContain('ended');
  });
  it('sells no language and no help with moving in', () => {
    expect(MODULE_CATALOG.filter((m) => /migrat|onboard/i.test(`${m.key} ${m.name}`))).toEqual([]);
    for (const m of MODULE_CATALOG.filter((x) => x.key.startsWith('language'))) expect(m.neverGated).toBe(true);
  });
});
