// May staff dictate? Only the agency's own speech service hears it, nobody but the person themself is recorded, and nothing is kept, so no consent
// and no recording setup is asked for. The privacy officer's stop, the off switch for transcripts and the register of outside services still count.
import type { AgencyRow } from '../../lib/context.js';
import { processorProblem } from '../platform-console/processors.js';
import { switchedOff } from '../platform-console/switches.js';
import { visitSettings } from './settings.js';
import { selfHosted, speechHealth } from './speech.js';

export async function voiceProblem(agency: AgencyRow): Promise<string | null> {
  if (visitSettings(agency).capture.stopped) return 'The Privacy Officer turned off recording for the whole agency.'; const off = await switchedOff('ai', agency.id, 'transcripts'); if (off) return off.message;
  return await processorProblem(agency, 'speech', selfHosted.key) ?? ((await speechHealth()).ok ? null : 'Dictation is not connected.');
}
