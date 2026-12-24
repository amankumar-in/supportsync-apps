// What a member or helper reads by email when something about their account changed. Precedent: the security notices of Google and Slack (what changed, and what to do if it was not you).
import { mailIn } from '../messaging/mail.js';

const MINE = { en: ['If this was you, there is nothing you need to do.', 'If it wasn’t, please call us right away so that we can protect your account.'], es: ['Si fue usted, no tiene que hacer nada.', 'Si no fue usted, llámenos lo antes posible para que podamos proteger su cuenta.'] };
/** The email about a change of an account: what changed, and what to do when it was somebody else. */
export const securityMail = (subject: { en: string; es: string }, said: { en: string; es: string }) => ({ en: mailIn('en', subject.en, said.en, ...MINE.en), es: mailIn('es', subject.es, said.es, ...MINE.es) });
