// AI in the Inbox: a short account of a long conversation, and a translation of what a person typed
// or received (Front's AI summaries and translation). Read by a person, never sent or saved by itself.
// A conversation marked as sensitive stays closed to it.
import { aiMayRead } from './opened.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { threadFor } from '../messaging/service.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { aiSettings } from './settings.js';
import { memberFor, newNumbers } from './write.js';
import { aiText } from './texts.js';

const LAST = 60;

async function open(ctx: Parameters<typeof readerOf>[0], threadId: string) {
  if (!aiSettings(ctx.agency).buttons) throw forbidden(aiText('writing_off'));
  const reader = readerOf(ctx); const thread = await threadFor(reader, threadId);
  if (thread.sensitive && !aiMayRead(thread)) throw forbidden(aiText('restricted_conversation'));
  return { reader, thread, who: await memberFor(reader, thread.member_id) };
}

const Summary = z.object({ summary: z.string().trim().max(1200), open: z.array(z.string().trim().max(200)).max(6) });
defineAction({
  name: 'summarize_conversation', title: 'Summarize with AI', effect: 'read', permission: [], description: 'A short account of one conversation and what is still open in it. Nothing is saved or sent.',
  input: z.object({ thread_id: z.uuid().describe('The conversation.') }),
  run: async (ctx, i) => closedToAi(async () => {
    const { reader, thread, who } = await open(ctx, i.thread_id);
    const messages = await query<{ who: string; channel: string; at: Date; words: string }>(
      `select case when direction = 'in' then 'from them' when channel = 'note' then 'staff note' else 'from the agency' end as who, channel, created_at as at, left(body, 2000) as words
         from msg_message where thread_id = $1 and agency_id = $2 and deleted_at is null and status not in ('cancelled','blocked') order by created_at desc limit ${LAST}`, [thread.id, reader.agency.id]);
    if (!messages.length) throw badRequest('There is nothing to summarize yet.');
    const data = { member: who.member, subject: thread.subject, messages_oldest_first: messages.reverse() };
    return generate(reader, {
      kind: 'summarize_conversation', about: { object: 'conversation', id: i.thread_id }, material: { data, pronouns: who.pronouns }, schema: Summary, form: '{"summary": "what happened, in two to five sentences", "open": ["one thing still waiting, with who has to do it"]}',
      task: 'Summarize this conversation for a staff member who is taking it over. Use only what the messages say. List what is still open; leave the list empty when nothing is.',
      check: (v) => { const bad = newNumbers(`${v.summary} ${v.open.join(' ')}`, data); return bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []; },
    });
  }, { object: 'conversation', id: i.thread_id }),
});

const LANGUAGES = { english: 'English', spanish: 'Spanish' } as const;
defineAction({
  name: 'translate_in_conversation', title: 'Translate with AI', effect: 'read', permission: [], description: 'Translates words of a conversation, or a reply being written, for the person to read and check. Nothing is saved or sent.',
  input: z.object({ thread_id: z.uuid().describe('The conversation.'), text: z.string().trim().min(1).max(8000).describe('The words to translate.'), language: z.enum(['english', 'spanish']).describe('Language to translate into.') }),
  run: async (ctx, i) => closedToAi(async () => {
    const { reader, who } = await open(ctx, i.thread_id);
    const data = { words: i.text };
    return generate(reader, {
      kind: 'translate_in_conversation', about: { object: 'conversation', id: i.thread_id }, material: { data, pronouns: who.pronouns }, schema: z.object({ text: z.string().trim().min(1).max(16000) }), form: '{"text": "the translation"}',
      task: `Translate the words into ${LANGUAGES[i.language]}. Plain everyday words. Keep every name, number, date and time exactly. Add nothing and leave nothing out.`,
      check: (v) => { const bad = newNumbers(v.text, data); return bad.length ? [`These numbers are not in the words: ${bad.join(', ')}.`] : []; },
    });
  }, { object: 'conversation', id: i.thread_id }),
});
