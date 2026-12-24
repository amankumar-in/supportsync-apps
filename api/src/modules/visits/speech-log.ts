// A use of a speech model, in the same activity log as every other AI call, by feature (TELE-252). No words are kept here.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';

export async function logSpeech(agencyId: string, userId: string, roleKey: string, feature: 'transcription' | 'captions', model: string): Promise<void> {
  await query(`insert into assistant_run (agency_id, conversation_id, user_id, role_key, status, config, kind, model, started_at, ended_at) values ($1, null, $2, $3, 'done', 'speech', $4, $5, $6, $6)`, [agencyId, userId, roleKey, feature, model, now()]);
}
