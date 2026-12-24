// A use of a speech model, in the same activity log as every other AI call, by feature (TELE-252). No words are kept here.
import { endRun, startRun } from '../ai/log.js';

export async function logSpeech(agencyId: string, userId: string, roleKey: string, feature: 'transcription' | 'captions', model: string): Promise<void> {
  const run = await startRun({ agencyId, userId, role: roleKey, kind: feature, version: 'speech' }); await endRun(agencyId, run, { status: 'done', outcome: 'answered', model, used: { input: 0, cached: 0, output: 0 } });
}
