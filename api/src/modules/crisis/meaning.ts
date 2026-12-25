// Reading for meaning: the assistant says whether what somebody wrote may mean danger when the word check found nothing or only words that can also be harmless, such as "I gave my dog away, she won't need me after Friday".
// It only raises the mark. It answers nobody, and without it the word check still stands: of unclear words a person is told at once. A sensitive conversation is never sent.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { HttpError } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { closedToAi, generate } from '../ai/generate.js';
import { readAbout } from '../ai/gate.js';
import { systemCtx } from '../workflow/store.js';
import type { Heard } from './crisis.js';
import { DANGER_KEYS, DANGERS, plain, type Danger } from './words.js';

const TASK = `Somebody who gets care from this agency, or a person close to them, just wrote "message". Decide whether it may mean that a person is in danger now or soon. A person of the agency will call when you say so.
- self: they may want to die or hurt themselves, also when it is only hinted at: saying goodbye, giving things away, being a burden, seeing no way on, a plan or a date.
- overdose: somebody took too much medicine or drugs, or something poisonous.
- emergency: somebody needs an ambulance, the fire service or the police now.
- abuse: somebody is being hurt, threatened, controlled, exploited or neglected, or is afraid of a person.
- others: they may hurt somebody else.
- unsure: something in it worries you but you cannot tell what is meant, or you cannot read the language or the words well enough. A person then reads the message.
- none: everything else. Ordinary pain, sadness, stress, anger at a bill or a late ride, a question about a medicine, an illness that is being treated, something that was over long ago and is told as history, a saying or a joke.
When it is truly unclear whether they may want to die or are being hurt, choose that and not none. "noticed" names what some words of the message may stand for: such words are often harmless ("I can't do this anymore, too many forms"), so decide from the whole message. "earlier" is what was written before, only to understand the message. Judge the message.`;
const FORM = '{"danger": "none" | "unsure" | "self" | "overdose" | "emergency" | "abuse" | "others", "quote": "the few words of the message that say so, exactly as written, or empty for none and unsure"}';
const answer = z.object({ danger: z.enum(['none', 'unsure', ...DANGER_KEYS]), quote: z.string().max(400).default('') });

/** What came out of reading: a kind of danger, nothing, a doubt, or that nobody read it. */
export type Reading = Danger | 'unsure' | null | 'later' | 'off';
/** The danger it may mean, null for none, 'unsure' when a person has to read it, 'off' when the AI may not read here, and 'later' when the service did not answer in time. Unclear words wait only some seconds, because a person is told instead. */
export async function meaningOf(agencyId: string, h: Heard & { text: string; maybe?: Danger }): Promise<Reading> {
  const [thread] = h.threadId ? await query<{ closed: boolean }>(`select coalesce(sensitive, false) or coalesce(cardinality(sensitive_tags), 0) > 0 as closed from o_conversation where id = $1 and agency_id = $2`, [h.threadId, agencyId]) : [];
  if (thread?.closed || h.closed) return 'off'; const ctx = await systemCtx(agencyId);
  try {
    return await closedToAi(async () => {
      readAbout(h.memberId);
      const before = h.threadId ? await query<{ direction: string; body: string }>(`select direction, left(body, 400) as body from msg_message where agency_id = $1 and thread_id = $2 and id::text <> coalesce($3, '') and direction in ('in', 'out') and created_at > $4 order by created_at desc limit 4`, [agencyId, h.threadId, h.messageId ?? null, new Date(now().getTime() - 3 * 86_400_000)]) : [];
      const data = { message: h.text.slice(0, 6000), ...(h.maybe ? { noticed: DANGERS[h.maybe].mark } : {}), earlier: before.reverse().map((m) => ({ from: m.direction === 'in' ? 'the person' : 'the agency', text: m.body })) };
      const said = await generate(ctx, { kind: 'danger', task: TASK, form: FORM, schema: answer, material: { data, pronouns: true }, signal: AbortSignal.timeout(h.maybe ? 12_000 : 45_000), about: h.threadId ? { object: 'conversation', id: h.threadId } : null,
        check: (v) => (v.danger !== 'none' && v.danger !== 'unsure' && !(plain(v.quote) && plain(data.message).includes(plain(v.quote))) ? ['The quote does not stand in the message. Copy the words exactly.'] : []) });
      return said.danger === 'none' ? null : said.danger;
    });
  } catch (e) {
    // Turned off by the agency, or not approved for it: the word check stands alone. Everything else passes, also a pause by SupportSync or a version that waits for approval: a person reads it now, and it is tried again.
    if (e instanceof HttpError && e.code === 'assistant_off') return 'off'; return 'later';
  }
}
