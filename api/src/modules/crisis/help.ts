// How to get help now, for the person who wrote: 911, the 988 lifeline and the agency's own crisis line. On our pages it shows at once (crisis/door.ts); a text or an email is answered with it, one time while the mark stands.
// The words are fixed, in English and Spanish, and never written by AI. 988 answers in Spanish after pressing 2, and to the text word AYUDA.
import { discreetBecause } from '../messaging/discreet.js';
import type { AgencyRow } from '../../lib/context.js';
import { resolveClinicalSettings } from '../clinical/rules.js';
import { phoneWords } from '../messaging/call-instead.js';
import { mailIn } from '../messaging/mail.js';
import { messagingSettings } from '../messaging/settings.js';
import { sendToPerson } from '../messaging/send.js';
import { addressOf, loadPerson, normalizeAddress } from '../messaging/people.js';
import { queueOutbox } from '../scheduling/tables.js';
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { spanishIn } from '../languages/review.js';
import type { Heard } from './crisis.js';
import { writtenIn } from './words.js';

/** The agency's own crisis line, answered day and night (Admin, Screening setup), or null. */
export const ownLine = (agency: Pick<AgencyRow, 'settings'>): string | null => { const p = resolveClinicalSettings(agency.settings).crisisPhone?.trim(); return p ? phoneWords(p) : null; };
export const helpWords = (line: string | null) => ({
  en: `If anyone is in danger now, call 911. To talk to someone at any hour, call or text 988.${line ? ` Our crisis line: ${line}.` : ''} We told your care team.`,
  es: `Si alguien está en peligro ahora, llame al 911. Para hablar con alguien a cualquier hora, llame al 988 y oprima 2, o envíe AYUDA al 988.${line ? ` Nuestra línea de crisis: ${line}.` : ''} Avisamos a su equipo de atención.`,
});
/** The answer comes in the language they wrote in, whatever the record says. */
function inTheirWords(words: { en: string; es: string }, text: string | null | undefined): { en: string; es: string } {
  const wrote = spanishIn('messages') ? writtenIn(text) : null; return wrote ? { en: words[wrote], es: words[wrote] } : words;
}
export async function tellHelp(agency: AgencyRow, h: Heard & { text?: string | null }, since: Date): Promise<void> {
  if (!h.threadId || (h.channel !== 'sms' && h.channel !== 'email')) return; const { addEvent, participantsOf } = await import('../messaging/service.js');
  if ((await query(`select 1 from msg_message where agency_id = $1 and thread_id = $2 and channel = 'event' and body like '%911 and 988%' and created_at >= $3 limit 1`, [agency.id, h.threadId, since])).length) return;
  const words = inTheirWords(helpWords(ownLine(agency)), h.text); const say = (text: string) => addEvent(agency.id, h.threadId!, text, null);
  const wrote = (await participantsOf(h.threadId)).find((p) => p.kind !== 'staff' && (h.channel === 'sms' ? p.phone && p.phone === h.phone : p.email && p.email.toLowerCase() === h.email?.toLowerCase()));
  if (wrote?.ref_object && wrote.ref_id) {
    const person = await loadPerson(agency.id, wrote.ref_object, wrote.ref_id);
    if (person && addressOf(person, h.channel) !== normalizeAddress(h.channel, h.channel === 'sms' ? h.phone : h.email)) return say('They wrote from another number or address than the one on their record, so the help numbers 911 and 988 were not sent. Reply or call.');
    const answer = await sendToPerson({ agencyId: agency.id, userId: null, to: { person: { object: wrote.ref_object as never, id: wrote.ref_id } }, channel: h.channel, use: 'crisis_help', words,
      subject: { en: 'How to get help now', es: 'Cómo recibir ayuda ahora' }, mail: { en: mailIn('en', 'How to get help now', words.en), es: mailIn('es', 'Cómo recibir ayuda ahora', words.es) },
      about: { object: 'conversation', id: h.threadId }, urgent: 'The person wrote a moment ago that somebody may be in danger', key: `crisis:${h.messageId}` });
    // With discreet notifications only “Please call us” leaves.
    const [left] = answer.sent && answer.messageId ? await query<{ body: string }>(`select body from outbox_message where agency_id = $1 and id = $2`, [agency.id, answer.messageId]) : [];
    return say(answer.sent ? (left?.body.includes('988') ? 'Sent by itself: how to reach 911 and 988 now.' : `${discreetBecause(agency)}, so only “Please call us” was sent, without the numbers 911 and 988. Call now.`) : `The help numbers 911 and 988 could not be sent. ${answer.reasons[0] ?? ''} Call instead.`.trim());
  }
  // A number that nobody knows yet gets the answer like the one to HELP.
  if (h.channel === 'sms' && h.phone) { await queueOutbox({ agencyId: agency.id, channel: 'sms', to: h.phone, body: `${messagingSettings(agency).displayName}: ${words.en}`, kind: 'help_reply', at: now() }); return say('Sent by itself: how to reach 911 and 988 now.'); }
  return say('Nobody on file has this address, so the help numbers 911 and 988 were not sent. Reply or call.');
}
