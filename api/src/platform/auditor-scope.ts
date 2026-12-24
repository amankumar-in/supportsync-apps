// How far an outside auditor reads (modules/compliance/auditors.ts): the members and cases of the approved programs, and of dated records the approved days.
import type { ObjectDef } from './types.js';

export interface AuditorScope { id: string; programs: string[]; from: string; to: string; ends: string; part2: boolean; members: string[]; episodes: string[] }
/** Shown as they stand, whatever their date: what a member has, and what runs over a period. */
const STANDING = new Set(['member', 'episode', 'authorization', 'coverage', 'care_plan', 'consent']);

export function auditorClause(def: Pick<ObjectDef, 'key' | 'fields' | 'dateField'> | undefined, a: AuditorScope, p: (value: unknown) => string, t = 't'): string {
  if (!def) return 'false'; const link = (key: string, ref: string) => def.fields.some((f) => f.key === key && f.type === 'lookup' && f.ref === ref && !f.custom);
  const member = def.key === 'member' ? 'id' : link('member_id', 'member') ? 'member_id' : null; if (!member) return 'false';
  const parts = [`${t}.${member} = any(${p(a.members)}::uuid[])`];
  if (def.key === 'episode') parts.push(`${t}.id = any(${p(a.episodes)}::uuid[])`); else if (link('episode_id', 'episode')) parts.push(`(${t}.episode_id is null or ${t}.episode_id = any(${p(a.episodes)}::uuid[]))`);
  if (def.key !== 'episode' && link('program_id', 'program')) parts.push(`(${t}.program_id is null or ${t}.program_id = any(${p(a.programs)}::uuid[]))`);
  const dated = STANDING.has(def.key) ? undefined : def.fields.find((f) => f.key === def.dateField && ['date', 'datetime'].includes(f.type) && !f.sql);
  if (dated) { const on = dated.type === 'date' ? `${t}."${dated.key}"` : `agency_day(${t}.agency_id, ${t}."${dated.key}")`; parts.push(`coalesce(${on}, agency_day(${t}.agency_id, ${t}.created_at)) between ${p(a.from)}::date and ${p(a.to)}::date`); }
  return `(${parts.join(' and ')})`;
}
