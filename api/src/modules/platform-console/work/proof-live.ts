// What the console proves by itself: read where it happens, each time the page is opened, and never typed again in the proof locker. Counts and times only.
// Precedent: Vanta's automated tests, which stand beside the uploaded evidence and link to the system that they read.
import { query } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { count, usDay } from '../../../lib/words.js';
import { verifyConsoleAudit } from '../access.js';
import { approvalProblem, listProcessors } from '../processors.js';
import { drillProblems, listDrills } from '../service.js';
import { twoStepRule } from '../two-step.js';

export const LIVE = { audit_chain: 'Audit trail', backups: 'Backups', drills: 'Restore drills', two_step: 'Two-step verification of Operators', processors: 'Outside companies', incidents: 'Incidents', operators: 'Training and agreements of Operators', access_review: 'Access review', accessibility: 'Accessibility reports' } as const;
export type LiveKey = keyof typeof LIVE; export const LIVE_KEYS = Object.keys(LIVE) as [LiveKey, ...LiveKey[]];
/** `none`: there is nothing to show yet, which is not the same as good. */
export interface LiveProof { key: LiveKey; title: string; state: 'good' | 'warn' | 'bad' | 'none'; words: string; to: string }

const dayOf = (at: Date | string) => usDay(dayIn(DEFAULT_ZONE, new Date(at)));
export async function liveProof(): Promise<LiveProof[]> {
  const today = dayIn(DEFAULT_ZONE); const say = (key: LiveKey, state: LiveProof['state'], words: string, to: string): LiveProof => ({ key, title: LIVE[key], state, words, to });
  const chain = await verifyConsoleAudit(); const kept = new Map((await query<{ kind: string; ok: boolean; at: Date }>(`select distinct on (kind) kind, ok, at from pc_backup where kind in ('backup', 'restore_test') order by kind, at desc`)).map((r) => [r.kind, r]));
  const backup = kept.get('backup'); const test = kept.get('restore_test'); const old = Boolean(backup && now().getTime() - new Date(backup.at).getTime() > 48 * 3_600_000);
  const [drill] = (await listDrills()) as Array<{ started_at: Date; met: boolean }>; const drills = await drillProblems();
  const rule = await twoStepRule(); const companies = await listProcessors(); const wrong = companies.filter((p) => !p.approved_at || approvalProblem(p, today)).length;
  const [inc] = await query<{ open: number; year: number }>(`select count(*) filter (where resolved_at is null)::int as open, count(*) filter (where started_at > $1::timestamptz - interval '1 year')::int as year from pc_incident`, [now()]);
  const [ops] = await query<{ n: number; ready: number }>(`select count(*)::int as n, count(*) filter (where o.trained_on is not null and o.confidentiality_on is not null)::int as ready from platform_admin a left join pc_operator o on o.user_id = a.user_id where o.ends_on is null or o.ends_on >= $1`, [today]);
  const [last] = await query<{ at: Date }>(`select r.ended_at as at from pc_playbook_run r join pc_playbook p on p.id = r.playbook_id where p.key = 'access_review' and r.state = 'done' order by r.ended_at desc limit 1`); const review = last ? { on: dayIn(DEFAULT_ZONE, new Date(last.at)) } : null;
  const [barriers] = await query<{ open: number; late: number }>(`select count(*) filter (where state in ('new', 'working'))::int as open, count(*) filter (where state in ('new', 'working') and due_on < $1)::int as late from pc_barrier`, [today]);
  return [
    say('audit_chain', chain.intact ? 'good' : 'bad', chain.intact ? `${count(chain.entries, 'entry', 'entries')}, none changed or missing` : 'An entry was changed or is missing', '/console/audit'),
    say('backups', !backup ? 'none' : !backup.ok || test?.ok === false ? 'bad' : old ? 'warn' : 'good', !backup ? 'No backup was ever reported' : `Last backup ${dayOf(backup.at)}${backup.ok ? '' : ', failed'}. ${test ? `Last test ${dayOf(test.at)}${test.ok ? '' : ', failed'}` : 'Never tested'}`, '/console/health'),
    say('drills', !drill ? 'none' : drills.length ? 'warn' : 'good', !drill ? 'No drill is on record' : `Last drill ${dayOf(drill.started_at)}, ${drill.met ? 'within the targets' : 'a target was missed'}`, '/console/health'),
    say('two_step', rule.needed ? 'good' : 'warn', rule.needed ? 'Required for every Operator' : 'Not required on this server', '/console/operators'),
    say('processors', !companies.length ? 'none' : wrong ? 'warn' : 'good', !companies.length ? 'No company is on the register' : `${count(companies.length, 'company', 'companies')}${wrong ? `, ${wrong} not approved` : ', all approved with an agreement'}`, '/console/services'),
    say('incidents', inc!.open ? 'warn' : 'good', `${inc!.open ? `${inc!.open} open` : 'None open'}, ${inc!.year} in the last 12 months`, '/console/incidents'),
    say('operators', !ops!.n ? 'none' : ops!.ready < ops!.n ? 'warn' : 'good', `${ops!.ready} of ${count(ops!.n, 'Operator')} on record`, '/console/operators'),
    say('access_review', !review ? 'none' : review.on < addDays(today, -366) ? 'warn' : 'good', review ? `Last finished ${usDay(review.on)}` : 'None finished yet', '/console/playbooks'),
    say('accessibility', barriers!.late ? 'warn' : 'good', barriers!.open ? `${count(barriers!.open, 'open report')}${barriers!.late ? `, ${barriers!.late} late` : ''}` : 'No open report', '/console/accessibility'),
  ];
}
