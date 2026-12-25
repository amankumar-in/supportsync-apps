// Open tasks that were made before a task had a few words for a row (`short`): they get them, and the sentence the product writes today, by the sentence they carry. A record number that leaves the sentence
// becomes a line inside the task. A sentence that somebody typed or changed matches none of ours and stays. Runs at start and finds nothing the second time.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { allObjects } from '../../platform/registry.js';
import { ruleShort } from '../clinical/documentation-rules.js';
import { FOLLOW_UP_SHORT } from '../clinical/instruments.js';
import { EARLIER, type Earlier } from './earlier-sentences.js';
import { namedSubject, unnamedSubject } from './subject.js';
import { calledNameSql } from '../../platform/member-name.js';

interface Open { id: string; agency_id: string; subject: string; member_id: string | null; episode_id: string | null; description: string | null; source: string | null; rich: boolean; name: string | null; called: string | null }
const NUMBER = '[A-Z]{1,6}-[0-9]+';
const words = (was: string) => was.replace(/\{[^}]+\}/g, '').length;

/** Our sentence as a pattern. The number of the record may stand at its end, where a helper once added it. */
function pattern(was: string): { find: RegExp; keys: string[] } {
  const keys: string[] = []; const find = was.split(/(\{[^}]+\})/).map((part) => { const key = /^\{([^}]+)\}$/.exec(part)?.[1]; if (key) { keys.push(key); return key === '#' ? `(${NUMBER})` : '(.+?)'; } return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('');
  return { find: new RegExp(`^${find}${keys.includes('#') ? '' : `(?: (${NUMBER}))?`}$`), keys: keys.includes('#') ? keys : [...keys, '#'] };
}
// The one with the most words of its own goes first, so that a general sentence never takes a task from an exact one.
const OURS = [...EARLIER, ...Object.entries(FOLLOW_UP_SHORT).map(([was, short]): Earlier => [was, null, short])].sort((a, b) => words(b[0]) - words(a[0])).map((e) => ({ e, ...pattern(e[0]) }));

/** What a sentence on file reads today, or null when it is none of ours. */
export function today(sentence: string): { subject: string; short: string; number: string | null; about: string | null } | null {
  // Billing adds what waits for the work to the sentence that asks for it (billing/blockers.ts); the sentence before it is then ours too.
  const waits = /: \d[\d,]* charges? on hold$/.exec(sentence)?.[0]; const whole = ours(sentence); if (whole || !waits) return whole;
  const base = ours(sentence.slice(0, -waits.length)); return base && { ...base, subject: `${base.subject}${waits}` };
}
function ours(sentence: string): ReturnType<typeof today> {
  for (const { e, find, keys } of OURS) {
    const m = find.exec(sentence); if (!m) continue;
    const [, now, short, about]: Earlier = e; const said = Object.fromEntries(keys.map((k, i) => [k, m[i + 1] ?? null])); const number = said['#'] ?? null;
    const fill = (words: string) => words.replace(/\{([^}]+)\}/g, (_all, k: string) => said[k] ?? '');
    const subject = now === null ? (e[0].includes('{#}') || !number ? sentence : sentence.slice(0, -number.length - 1)) : fill(now);
    return { subject, short: fill(short), number: number && !subject.includes(number) ? number : null, about: about ? said[about] ?? null : null };
  }
  return null;
}

/** At the start: every open task the product made gets its few words. Says how many did. */
export async function shortWordsOnFile(): Promise<number> {
  const kind = new Map(allObjects().filter((o) => o.numberPrefix).map((o) => [o.numberPrefix!, o.label])); let done = 0;
  for (const a of await query<{ id: string }>(`select id from agency order by created_at`)) await inAgency(a.id, async () => {
    const open = await query<Open>(`select t.id, t.agency_id, t.subject, t.member_id, t.episode_id, t.description, t.source, t.description_rich is not null as rich, trim(concat_ws(' ', m.first_name, m.last_name)) as name, ${calledNameSql('m')} as called
      from o_task t left join o_member m on m.id = t.member_id and m.agency_id = t.agency_id
      where t.agency_id = $1 and t.short is null and t.deleted_at is null and t.status not in ('done', 'cancelled') and t.source_key is not null and coalesce(t.source, 'person') not in ('person', 'manual', 'workflow') and coalesce(cardinality(t.episode_tags), 0) = 0`, [a.id]);
    for (const t of open) {
      const said = unnamedSubject(t.subject, [t.called, t.name]); const rule = t.source === 'Documentation rule' ? /^Complete (.+)$/.exec(said)?.[1] : null;
      const now = rule ? { subject: said, short: ruleShort(rule), number: null, about: rule } : today(said); if (!now) continue;
      const fact = now.number ? `${kind.get(now.number.split('-')[0]!) ?? 'Number'}: ${now.number}` : null; const told = !now.number || Boolean(t.description?.includes(now.number));
      // Formatted details are not rewritten here: where they lack the number, the sentence keeps it.
      const subject = !told && t.rich ? t.subject : t.member_id ? await namedSubject({ agencyId: a.id, query }, { ...t, subject: now.subject }) : now.subject;
      await query(`update o_task set subject = $3, short = $4, about = coalesce(about, $5), description = $6 where agency_id = $1 and id = $2`,
        [a.id, t.id, subject.slice(0, 250), now.short, t.member_id ? null : (now.about ?? fact?.replace(': ', ' ') ?? null)?.slice(0, 80) ?? null, !told && !t.rich ? [t.description, fact].filter(Boolean).join('\n') : t.description]);
      done += 1;
    }
  });
  return done;
}
