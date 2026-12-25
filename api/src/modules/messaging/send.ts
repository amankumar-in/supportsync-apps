// The one way to text or email a member, helper, lead or partner contact from any part of the product. The caller says who, what for and the words; every sending rule is checked here (permission, opt-out,
// safety hold, a member who died, a closed case, confirmed number, wording, private details, length, limits, quiet hours) and once more at the moment the message leaves (sender.ts).
// Either it is queued, or the answer says in words why not. Nothing else queues a message to a member: queueOutbox is for staff and for people outside.
import { attachedFiles } from '../../db/files.js';
import { inOwnWords } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import { callInstead, tellInstead } from './call-instead.js';
import { loadPerson, peopleOnAddress, type PersonObject } from './people.js';
import { eachWord, type Mail, mailText, withNumber } from './mail.js';
import { messagingSettings, numberOf } from './settings.js';
import { memberLink } from '../portal/links.js';
import { composeOutside, itemWords, langOf, STAFF_ASSISTED, type Check, type MergeData, type NoticeEvent } from './rules.js';
import { decide, logBlocked, missingText, renderFor, templatesFor, type TemplateRow } from './service.js';
import { caseIsClosed, SEND_USES, type SendUse, type SendUseRule } from './uses.js';

/** The words, in English, and in Spanish where the product has them. The person's written language decides. */
export type Words = string | { en: string; es?: string };
export interface SendToPerson {
  agencyId: string; /** Who asked for it; nobody for the software's own work. */ userId: string | null;
  to: { memberId: string } | { helperId: string } | /** Any person on file, also a contact or a lead. */ { person: { object: PersonObject; id: string } };
  /** "either": by text when the rules allow it, else by email. */ channel: 'sms' | 'email' | 'either';
  use: SendUse;
  /** For a use that serves several kinds, such as `member_notice`: what it is about, for the choices of the member, and what staff tell a staff-assisted member ("a new document"). */ event?: NoticeEvent; tell?: string;
  /** For `member_notice`: how many things wait. The words are the product's own ("You have 1 item to review" with the link to the member website) and never say what it is. */ count?: number;
  /** Fixed wording of the product, without a name, a service or any health detail. The agency's name and the way to opt out are added here. */ words?: Words; subject?: Words; /** False: the words were typed for this message and nobody approved them. */ approved?: boolean; /** Many people get these words: the rules for lists apply. */ bulk?: boolean;
  /** The email made of its parts, in place of `words` when it goes by email. `words` is then the text message. */ mail?: { en: Mail; es: Mail };
  /** Instead of words: a message template that somebody approved, with more merge fields when it needs them. */ templateId?: string; data?: MergeData;
  /** The record it is about, shown in the message log. */ about?: { object: string; id: string }; episodeId?: string | null;
  /** Not before this time, and not at all when it could only go after this one. */ notBefore?: Date | null; notAfter?: Date | null;
  /** A warning to the phone or email that is about to be replaced: it goes there, so the check as it leaves must not stop it for having changed. */ beforeItChanges?: boolean;
  /** The same key is sent once, however often it is asked for. */ key?: string;
  /** For the neutral words: where the link opens, so that the person lands on the item after sign-in (PORT-029). `item` is used where the text stays one short
   *  message with it, `section` otherwise. Neither says anything about the person. */ page?: { item: string; section: string };
  attachments?: Array<{ filename: string; content_type: string; content: string }>;
  /** Only the answer: nothing is queued and nothing is logged. */ ask?: boolean;
  /** The person asked for it a moment ago (a one-time code), with the reason: quiet hours do not hold it. */ urgent?: string;
}
export type SendAnswer =
  | { sent: true; channel: 'sms' | 'email'; messageId: string | null; /** When it leaves; null is now. */ at: Date | null; /** Why it waits. */ waits: string | null; again?: boolean }
  | { sent: false; reasons: string[]; checks: Check[] };

/** What the record shows in place of a code: a code in a message is a key to the account, so staff never read it. */
const HIDDEN = 'Sign-in code (not shown)';
const pick = (w: Words | undefined, es: boolean) => (w === undefined ? undefined : typeof w === 'string' ? w : es && w.es ? w.es : w.en);
const no = (...reasons: string[]): SendAnswer => ({ sent: false, reasons, checks: [] });

export async function sendToPerson(input: SendToPerson): Promise<SendAnswer> {
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [input.agencyId]); if (!agency) throw notFound('Agency');
  const rule: SendUseRule = SEND_USES[input.use]; if (!rule) { const error = new Error(`Unknown kind of message: ${String(input.use)}`); logFailure('Send request')(error); throw badRequest('This kind of message is not known, so nothing was sent.'); }
  if (rule.neutral ? input.words || input.templateId : Boolean(input.words) === Boolean(input.templateId)) throw badRequest(rule.neutral ? 'This notice has fixed text. Don’t add text or a template.' : 'Enter a message or select a template, not both.');
  const who = 'person' in input.to ? input.to.person : 'memberId' in input.to ? { object: 'member', id: input.to.memberId } : { object: 'member_contact', id: input.to.helperId }; const person = await loadPerson(agency.id, who.object, who.id); if (!person) throw notFound(who.object === 'member' ? 'Member' : who.object === 'member_contact' ? 'Helper' : 'Person');
  if (input.key && !input.ask) {
    const [before] = await query<{ id: string; channel: 'sms' | 'email' }>(`select id, channel from outbox_message where agency_id = $1 and kind = $2 and meta ->> 'key' = $3 and status in ('queued', 'sent', 'delivered') limit 1`, [agency.id, input.use, input.key]); if (before) return { sent: true, channel: before.channel, messageId: before.id, at: null, waits: null, again: true };
  }
  // A staff-assisted member gets no notice from any step: staff tell them.
  if (person.kind === 'member' && person.staffAssisted && !rule.answers && !person.deceased && (rule.afterClose || !(await caseIsClosed(agency.id, person.id, input.episodeId ?? null)))) {
    if (!input.ask) await tellInstead(agency.id, person.id, { what: input.tell ?? rule.tell, key: `${input.key ?? input.about?.id ?? person.id}:${input.use}`, episodeId: input.episodeId ?? null, fallback: input.userId });
    return no(input.ask ? STAFF_ASSISTED : `${STAFF_ASSISTED} A task was created for them.`);
  }
  if (input.channel === 'either') {
    const text = await one('sms', true); if (text.sent) return one('sms', input.ask === true); const answer = await one('email', input.ask === true); if (answer.sent) return answer;
    return { ...answer, reasons: [...text.reasons.map((r) => `Text: ${r}`), ...answer.reasons.map((r) => `Email: ${r}`)] };
  }
  return one(input.channel, input.ask === true);

  async function one(channel: 'sms' | 'email', ask: boolean): Promise<SendAnswer> {
    const lang = langOf(person!.language); const es = lang === 'es'; let body = pick(input.words, es) ?? ''; let subject = pick(input.subject, es) ?? null; let approved = input.approved !== false; let templateId: string | null = null;
    let mail = channel === 'email' ? input.mail?.[es ? 'es' : 'en'] ?? null : null; if (mail) { if (!es) mail = await eachWord(mail, (w) => inOwnWords(agency!.id, w)); mail = withNumber(mail, numberOf(agency!)); body = mailText(mail); }
    if (!es && input.words) { if (!mail) body = await inOwnWords(agency!.id, body); subject = subject && await inOwnWords(agency!.id, subject); }
    if (rule.neutral) {
      const at = (page: string) => itemWords(memberLink(agency!, page), lang, input.count, messagingSettings(agency!).displayName); let w = at(input.page?.item ?? '');
      if (channel === 'sms' && input.page && composeOutside('sms', rule.purpose, w.sms, { agencyName: messagingSettings(agency!).displayName, lang }).body.length >= 160) w = at(input.page.section);
      body = channel === 'sms' ? w.sms : w.email; subject = w.subject;
    }
    if (input.templateId) {
      const all = await templatesFor(agency!.id, input.userId); if (!all.some((t) => t.id === input.templateId)) return no('The message template no longer exists.'); const r = await renderFor(agency!, all, input.templateId, person, null, input.data);
      const t: TemplateRow = r.template; if (t.active === false) return no(`The template “${t.name}” is retired.`); if (r.missing.length) return no(missingText(r.missing)); body = r.body; subject = r.subject ?? subject; approved = t.approved === true; templateId = t.id;
      if (!approved && channel === 'email') return no(`The template “${t.name}” is not approved yet.`);
    }
    const at = now(); const start = input.notBefore && input.notBefore > at ? input.notBefore : at; const use = rule;
    // The rules are read for the moment it would leave, so a message for tomorrow morning is not held for tonight's quiet hours.
    const d = await decide(agency!, { person, channel, purpose: use.purpose, body, subject, fromApprovedTemplate: approved, typed: !input.templateId && input.approved === false, at: start, use: input.use, ...(input.event ? { notice: input.event } : {}), ...(input.bulk ? { recipients: 2 } : {}), episodeId: input.episodeId ?? null, urgentReason: input.urgent ?? null });
    const reasons = [...(d.decision.outcome === 'block' ? d.decision.reasons : []), ...(d.connectionReason ? [d.connectionReason] : [])]; const leaves = d.decision.outcome === 'hold' ? d.decision.sendAt! : start; 
    // A code opens an account, so it never goes to a phone that somebody else answers too (PLAT-089). The same person on another list has the same name.
    if (rule.secret && channel === 'sms' && d.address && (await peopleOnAddress(agency!.id, 'sms', d.address)).some((p) => p.id !== person!.id && p.name.toLowerCase() !== person!.name.toLowerCase())) reasons.push('Several people share this phone number, so a code cannot be texted to it. Check who the person is and give them a code.');
    if (!reasons.length && input.notAfter && leaves > input.notAfter) reasons.push('It couldn’t be sent before the time it refers to.');
    const log = { agencyId: agency!.id, channel, address: d.address, person, purpose: input.use, checks: d.decision.checks, userId: input.userId, about: input.about ?? null, templateId };
    if (!ask && reasons.length) await d.keepSeen?.();
    if (reasons.length) { if (!ask) { await logBlocked({ ...log, outcome: 'blocked', reasons }); if (!d.connectionReason && input.channel !== 'either') await callInstead(agency!.id, person, input.use, d.decision.checks, reasons, input.about ?? null, input.channel).catch(logFailure('Task to call the member')); } return { sent: false, reasons, checks: d.decision.checks }; }
    const later = leaves > at ? leaves : null; const waits = d.decision.outcome === 'hold' ? d.decision.reasons.join(' ') : null; if (ask) return { sent: true, channel, messageId: null, at: later, waits };
    const [row] = await query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, member_id, user_id, kind, attachments, meta, scheduled_at, next_attempt_at, created_by, created_at) values ($1,$2,$3,$3,$4,$5,'queued',$6,$7,$8,$9,$10,$11,$12,$13,$13,$9,$14) returning id`,
      [agency!.id, channel, d.address, d.outside!.subject, d.outside!.body, input.about?.object ?? null, input.about?.id ?? null, person!.memberId, input.userId, input.use, JSON.stringify(attachedFiles(agency!.id, input.attachments)),
        JSON.stringify({ checks: d.decision.checks.map((c) => ({ code: c.code, passed: c.passed, effect: c.effect })), recheck: !input.beforeItChanges, use: input.use, ...(mail && d.outside!.body.startsWith(body) ? { mail } : {}), ...(rule.secret ? { secret: true } : {}), ...(input.event ? { notice: input.event } : {}), ...(input.bulk ? { recipients: 2 } : {}), ...(rule.answers ? { answer: true } : {}), episode_id: input.episodeId ?? null, person_object: person!.object, person_id: person!.id, purpose: use.purpose, staff_body: rule.secret ? HIDDEN : body, staff_subject: subject, from_template: approved, ...(!input.templateId && input.approved === false ? { typed: true } : {}), template_id: templateId, ...(input.urgent ? { urgent_reason: input.urgent } : {}), ...(input.key ? { key: input.key } : {}) }), later, at]);
    if (waits) await logBlocked({ ...log, outcome: 'held', reasons: [waits], messageId: null }); if (templateId) await query(`update o_message_template set use_count = coalesce(use_count, 0) + 1 where id = $1`, [templateId]);
    return { sent: true, channel, messageId: row!.id, at: later, waits };
  }
}
/** The refusal as one sentence for a screen: "Not sent. …" */
export const notSent = (a: Extract<SendAnswer, { sent: false }>): string => `Not sent. ${a.reasons[0] ?? ''}`;
