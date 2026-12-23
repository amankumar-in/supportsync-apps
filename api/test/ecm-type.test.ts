// Two program types are ECM ("ecm" and care after release, "reentry"). Code that compares the type with "ecm" leaves members out of figures and files for the plan,
// so the question is asked in one place: ECM_TYPES, isEcmType and isEcmSql in modules/casework/program-rules.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');
/** These choose or name one certain program, and don't ask whether a case is ECM. */
const NAMING = new Set(['modules/workflow/seed.ts', 'modules/platform-console/packs/store.ts']);
/** The type of a program compared with ECM alone, in code or in SQL. */
const ALONE = /type\)?\s*(===|!==|==|!=|=|<>)\s*'ecm'|'ecm'\s*(===|!==)|\[[^\]]*'ecm'[^\]]*\]\.includes|type in \((?![^)]*'reentry')[^)]*'ecm'[^)]*\)/i;
/** Still to be changed by the builder of the area. Take a file off the list when it is done; add none. */
const WAITING = new Set([
  'modules/benefits/service.ts',
  'modules/billing/lines.ts',
  'modules/casework/auth-use.ts',
  'modules/casework/authorization.ts',
  'modules/clinical/forms.ts',
  'modules/clinical/group-notes.ts',
  'modules/clinical/note-rules.ts',
  'modules/clinical/notes.ts',
  'modules/clinical/plan-start.ts',
  'modules/clinical/tcs.ts',
  'modules/clinical/transitions.ts',
  'modules/eligibility/reviews.ts',
  'modules/exchange/inbound.ts',
  'modules/exchange/outbound.ts',
  'modules/exchange/reconcile.ts',
  'modules/intake/loop.ts',
  'modules/planforms/facts.ts',
  'modules/planforms/hand.ts',
  'modules/reports/required-figures.ts',
  'objects/screening.ts',
]);
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.ts') ? [join(dir, f.name)] : []));

it('asks whether a program is ECM in one place', () => {
  const found = files(SRC).filter((f) => !f.includes('scripts') && ALONE.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f).replaceAll('\\', '/'));
  expect(found.filter((f) => !WAITING.has(f) && !NAMING.has(f)), 'Use isEcmType or isEcmSql from modules/casework/program-rules.ts').toEqual([]);
});
