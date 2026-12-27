// The blank PDFs of plans and of the state are their publishers' files and are not in this repository. Tests that work on
// the real files take them from here. Where the files are missing, one test fails and says which: they are never skipped in silence.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { it } from 'vitest';

const research = path.resolve(process.cwd(), '../../research');
/** The first plan's blanks, each named by its form (REF-ADULT.pdf). */
export const PLAN_BLANKS = process.env.PLANFORM_BLANK_DIR ?? path.join(research, 'SupportSync_Handoff_Addendum_A1/blanks');
/** The state's blanks, under the names they have in the research folder. */
export const STATE_BLANKS = process.env.STATE_BLANK_DIR ?? path.join(research, 'SupportSync_State_Core/sources');
export const ASCMI_AB133 = path.join(STATE_BLANKS, 'SC16_ASCMI-Form-AB-133-English.pdf');
/** The files another plan published, as they were collected for the form library. */
export const LIBRARY_BLANKS = process.env.LIBRARY_BLANK_DIR ?? path.join(research, 'SupportSync_State_Core/plan_sources/P01');

/** Whether the tests of `what` can run. With a test database but without the files, this adds one test that fails and names what is missing. */
export function filesFor(what: string, files: string[]): boolean {
  if (!process.env.TEST_DATABASE_URL) return false;
  const missing = files.filter((f) => !existsSync(f)); if (!missing.length) return true;
  it(`${what}: the blank PDFs are on this machine`, () => {
    throw new Error(`NOT TESTED: ${what}. These files are missing: ${missing.join(', ')}. Get them from the research folder, or name their folders in PLANFORM_BLANK_DIR (plan), STATE_BLANK_DIR (state) and LIBRARY_BLANK_DIR (form library).`);
  });
  return false;
}
