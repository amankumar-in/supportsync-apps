// The text of a required report. The AI writes sentences and puts the name of a figure where a number goes; the app fills in the count. A number
// typed by the AI is refused. A draft is prepared two weeks before the due date once the period has figures.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { FIGURES } from '../reports/required-figures.js';
import { countsOf, isOpen, openPeriod, periodName, TOKEN, tokenProblem } from '../reports/required.js';
import { draftKind, type Found } from './drafts.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { aiSettings } from './settings.js';
import { newNumbers } from './write.js';
import { aiText } from './texts.js';

const Text = z.object({ text: z.string().trim().min(1).max(4000) });
async function write(reader: Ctx, periodId: string, section: string, words: string, how: string, before: string | null): Promise<string> {
  const { p, r } = await openPeriod(reader, periodId); const s = r.sections.find((x) => x.key === section); if (!s) throw badRequest('This section is not in the report.'); const c = await countsOf(reader, r, p); const rows = r.figures ? FIGURES[r.figures]!.rows : [];
  if (!words && (s.ai !== 'figures' || !c)) throw fieldError('words', 'Write or say a few words first.'); const figures = rows.map((x) => ({ name: x.key, means: x.label, this_period: c?.now[x.key] ?? 0, period_before: c?.before?.[x.key] ?? null }));
  const data = { report: r.name, receiver: r.goes_to, period: periodName(p.period_start, p.period_end), section: s.label, figures, words_of_the_staff_member: words || null, ...(before ? { text_written_before: before } : {}) }; const keys = rows.map((x) => x.key);
  const v = await generate(reader, { kind: 'report_text', material: { data, pronouns: true }, schema: Text, form: '{"text": "the section"}',
    task: `Write the section "${s.label}" of a report to a health plan or an authority: two to five plain sentences for a reader who knows the program. ${words ? 'Turn the staff member’s own words into clear sentences and keep every fact in them.' : 'Say what the figures show together, in the order the work happens, such as how many were reached out of those assigned. Compare with the period before only for the one or two figures that matter most, and not at all when that period is all zero. Give no reason for a change: the figures do not say why.'} Where a number from the figures goes, write its name in double braces, such as {{${keys[0] ?? 'name'}}} for this period and {{before.${keys[0] ?? 'name'}}} for the period before. Never type such a number yourself.${how === 'shorter' ? ' Make the text written before about half as long.' : how === 'again' ? ' Write it in another way than the text written before.' : ''}`,
    check: (x) => { const wrong = tokenProblem(x.text, keys); const plain = x.text.replace(TOKEN, ''); const typed = newNumbers(plain, { words, period: data.period }); return [...(wrong ? [wrong] : []), ...(typed.length ? [`Numbers typed by hand: ${typed.join(', ')}. Use the names in double braces, and leave out any number that is not a figure.`] : [])]; } }); return v.text;
}
defineAction({
  name: 'write_report_section', title: 'Write a report section with AI', effect: 'read', permission: ['reports.build'], description: 'Writes one section of a required report from its figures or from the person’s own words. Numbers stay tied to the table. Nothing is saved.',
  input: z.object({ id: z.uuid().describe('The period of the report.'), section: z.string().max(60).describe('Key of the section.'), words: z.string().max(8000).describe('What the person typed.'), how: z.enum(['write', 'shorter', 'again']).describe('Write it, write it shorter, or write it another way.'), before: z.string().max(8000).nullish().describe('The text it wrote before.') }),
  run: async (ctx, i) => closedToAi(async () => { if (!aiSettings(ctx.agency).buttons) throw forbidden(aiText('writing_off')); isOpen((await openPeriod(ctx, i.id)).p); return { text: await write(readerOf(ctx), i.id, i.section, i.words.trim(), i.how, i.how === 'write' ? null : i.before ?? null) }; }),
});

draftKind('report', {
  find: async (agency) => query<Found>(
    `select p.id::text as material, r.owner_id, null as member_id, 'required_report' as record_type, p.id::text as record_id from required_report_period p join required_report r on r.id = p.report_id
      where p.agency_id = $1 and p.status = 'open' and r.active and r.figures is not null and r.owner_id is not null and p.period_end < $2::date and p.due_on <= $3::date and exists (select 1 from jsonb_array_elements(r.sections) s where s->>'ai' = 'figures' and coalesce(p.texts->(s->>'key')->>'text', '') = '') order by p.due_on limit 5`, [agency.id, dayIn(agency.timezone, now()), addDays(dayIn(agency.timezone, now()), 14)]),
  still: async (d) => (await query(`select 1 from required_report_period where id::text = $1 and status = 'open'`, [d.record_id])).length > 0,
  make: async (reader, f) => {
    if (!reader.can('reports.build')) return null; const { p, r } = await openPeriod(reader, f.record_id); let n = 0;
    // The report is not a member's record and is not final before approval, so the draft is written where it will be read.
    for (const s of r.sections.filter((x) => x.ai === 'figures' && !p.texts?.[x.key]?.text?.trim())) { const text = await write(reader, p.id, s.key, '', 'write', null); await query(`update required_report_period set texts = jsonb_set(texts, array[$2], $3::jsonb), updated_at = $4 where id = $1 and status = 'open' and coalesce(texts->$2->>'text', '') = ''`, [p.id, s.key, JSON.stringify({ text, by_ai: true, by: 'AI', at: now().toISOString() }), now()]); n += 1; }
    return n ? { title: `${r.name}, ${periodName(p.period_start, p.period_end)}`, made_from: 'Figures from signed records', content: { sections: n } } : null;
  },
});
