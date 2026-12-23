// The one way to text or email a member, helper, lead or partner contact from any part of the product. The caller says who, what for and the words; every sending rule is checked here (permission, opt-out,
// safety hold, a member who died, a closed case, confirmed number, wording, private details, length, limits, quiet hours) and once more at the moment the message leaves (sender.ts).
// Either it is queued, or the answer says in words why not. Nothing else queues a message to a member: queueOutbox is for staff and for people outside.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import { callInstead } from './call-instead.js';
import { loadPerson } from './people.js';
import { memberLink } from '../portal/links.js';
import { itemWords, langOf } from './rules.js';
import { decide, logBlocked, missingText, renderFor, templatesFor } from './service.js';
import { SEND_USES } from './uses.js';
const pick = (w, es) => (w === undefined ? undefined : typeof w === 'string' ? w : es && w.es ? w.es : w.en);
const no = (...reasons) => ({ sent: false, reasons, checks: [] });
export async function sendToPerson(input) {
    const [agency] = await query(`select * from agency where id = $1`, [input.agencyId]);
    if (!agency)
        throw notFound('Agency');
    const rule = SEND_USES[input.use];
    if (rule.neutral ? input.words || input.templateId : Boolean(input.words) === Boolean(input.templateId))
        throw badRequest(rule.neutral ? 'This notice has fixed words. Leave the words and the template out.' : 'Give the words of the message or a template, one of the two.');
    const who = 'person' in input.to ? input.to.person : 'memberId' in input.to ? { object: 'member', id: input.to.memberId } : { object: 'member_contact', id: input.to.helperId };
    const person = await loadPerson(agency.id, who.object, who.id);
    if (!person)
        throw notFound(who.object === 'member' ? 'Member' : who.object === 'member_contact' ? 'Helper' : 'Person');
    if (input.key && !input.ask) {
        const [before] = await query(`select id, channel from outbox_message where agency_id = $1 and kind = $2 and meta ->> 'key' = $3 and status in ('queued', 'sent', 'delivered') limit 1`, [agency.id, input.use, input.key]);
        if (before)
            return { sent: true, channel: before.channel, messageId: before.id, at: null, waits: null, again: true };
    }
    if (input.channel === 'either') {
        const text = await one('sms', true);
        if (text.sent)
            return one('sms', input.ask === true);
        const answer = await one('email', input.ask === true);
        if (answer.sent)
            return answer;
        return { ...answer, reasons: [...text.reasons.map((r) => `Text: ${r}`), ...answer.reasons.map((r) => `Email: ${r}`)] };
    }
    return one(input.channel, input.ask === true);
    async function one(channel, ask) {
        const lang = langOf(person.language);
        const es = lang === 'es';
        let body = pick(input.words, es) ?? '';
        let subject = pick(input.subject, es) ?? null;
        let approved = input.approved !== false;
        let templateId = null;
        if (rule.neutral) {
            const w = itemWords(memberLink(agency), lang, input.count);
            body = channel === 'sms' ? w.sms : w.email;
            subject = w.subject;
        }
        if (input.templateId) {
            const all = await templatesFor(agency.id, input.userId);
            if (!all.some((t) => t.id === input.templateId))
                return no('The message template no longer exists.');
            const r = await renderFor(agency, all, input.templateId, person, null, input.data);
            const t = r.template;
            if (t.active === false)
                return no(`The template “${t.name}” is retired.`);
            if (r.missing.length)
                return no(missingText(r.missing));
            body = r.body;
            subject = r.subject ?? subject;
            approved = t.approved === true;
            templateId = t.id;
            if (!approved && channel === 'email')
                return no(`The template “${t.name}” is not approved yet.`);
        }
        const at = now();
        const start = input.notBefore && input.notBefore > at ? input.notBefore : at;
        const use = rule;
        // The rules are read for the moment it would leave, so a message for tomorrow morning is not held for tonight's quiet hours.
        const d = await decide(agency, { person, channel, purpose: use.purpose, body, subject, fromApprovedTemplate: approved, at: start, use: input.use, ...(input.bulk ? { recipients: 2 } : {}), episodeId: input.episodeId ?? null, urgentReason: input.urgent ?? null });
        const reasons = [...(d.connectionReason ? [d.connectionReason] : []), ...(d.decision.outcome === 'block' ? d.decision.reasons : [])];
        const leaves = d.decision.outcome === 'hold' ? d.decision.sendAt : start;
        if (!reasons.length && input.notAfter && leaves > input.notAfter)
            reasons.push('It could only go out after the time it is for.');
        const log = { agencyId: agency.id, channel, address: d.address, person, purpose: input.use, checks: d.decision.checks, userId: input.userId, about: input.about ?? null, templateId };
        if (reasons.length) {
            if (!ask) {
                await logBlocked({ ...log, outcome: 'blocked', reasons });
                if (!d.connectionReason && input.channel !== 'either')
                    await callInstead(agency.id, person, input.use, d.decision.checks, reasons, input.about ?? null).catch(logFailure('Task to call the member'));
            }
            return { sent: false, reasons, checks: d.decision.checks };
        }
        const later = leaves > at ? leaves : null;
        const waits = d.decision.outcome === 'hold' ? d.decision.reasons.join(' ') : null;
        if (ask)
            return { sent: true, channel, messageId: null, at: later, waits };
        const [row] = await query(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, member_id, user_id, kind, attachments, meta, scheduled_at, next_attempt_at, created_by, created_at) values ($1,$2,$3,$3,$4,$5,'queued',$6,$7,$8,$9,$10,$11,$12,$13,$13,$9,$14) returning id`, [agency.id, channel, d.address, d.outside.subject, d.outside.body, input.about?.object ?? null, input.about?.id ?? null, person.memberId, input.userId, input.use, JSON.stringify(input.attachments ?? []),
            JSON.stringify({ recheck: true, use: input.use, ...(input.bulk ? { recipients: 2 } : {}), ...(rule.answers ? { answer: true } : {}), episode_id: input.episodeId ?? null, person_object: person.object, person_id: person.id, purpose: use.purpose, staff_body: body, staff_subject: subject, from_template: approved, template_id: templateId, ...(input.urgent ? { urgent_reason: input.urgent } : {}), ...(input.key ? { key: input.key } : {}) }), later, at]);
        if (waits)
            await logBlocked({ ...log, outcome: 'held', reasons: [waits], messageId: null });
        if (templateId)
            await query(`update o_message_template set use_count = coalesce(use_count, 0) + 1 where id = $1`, [templateId]);
        return { sent: true, channel, messageId: row.id, at: later, waits };
    }
}
/** The refusal as one sentence for a screen: "Not sent. …" */
export const notSent = (a) => `Not sent. ${a.reasons.join(' ')}`;
