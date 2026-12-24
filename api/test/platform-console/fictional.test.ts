import { describe, expect, it } from 'vitest';
import { assertFictionalName, assertNoFileImport } from '../../src/modules/platform-console/fictional.js';

const agency = (platform?: object) => ({ settings: platform ? { platform } : {} });
describe('demo and trial agencies hold fictional people only (CONS-038)', () => {
  it('refuses a real name and a file', () => {
    for (const kind of ['demo', 'trial']) {
      expect(() => assertFictionalName(agency({ kind }), 'member', { first_name: 'Maria', last_name: 'Lopez' }, null)).toThrow('real data needs a signed BAA');
      expect(() => assertFictionalName(agency({ kind }), 'referral', { person_first_name: 'Maria' }, null)).toThrow();
      expect(() => assertNoFileImport(agency({ kind }))).toThrow('real data needs a signed BAA');
      expect(() => assertFictionalName(agency({ kind }), 'member', { first_name: 'ZZTEST Maria', last_name: 'Lopez' }, null)).not.toThrow();
      expect(() => assertFictionalName(agency({ kind }), 'member', { phone: '1' }, { first_name: 'Maria', last_name: 'Lopez' })).not.toThrow();
      expect(() => assertFictionalName(agency({ kind }), 'member', { last_name: 'Diaz' }, { first_name: 'Maria', last_name: 'Lopez' })).toThrow();
      expect(() => assertFictionalName(agency({ kind }), 'contact', { first_name: 'Dana' }, null)).not.toThrow();
    }
  });
  it('leaves production, the sales workspace and unmarked agencies alone', () => {
    for (const a of [agency(), agency({ kind: 'production' }), agency({ kind: 'demo', company: true }), agency({ kind: 'practice' })]) {
      expect(() => assertFictionalName(a, 'member', { first_name: 'Maria' }, null)).not.toThrow(); expect(() => assertNoFileImport(a)).not.toThrow();
    }
  });
});
