// A page can ask visitors to prove their email address or phone before a booking counts: six digits, good for ten minutes.
import { createHash, randomInt } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { type Mail, small, text } from '../messaging/mail.js';
import { platformInfo } from '../platform-console/tenant-info.js';
import { queueOutbox } from './tables.js';

registerDdl(`create table if not exists booking_code (
  id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, booking_page_id uuid not null, contact text not null, code_hash text not null,
  expires_at timestamptz not null, attempts integer not null default 0, used_at timestamptz, created_at timestamptz not null)`,
`create index if not exists booking_code_contact_idx on booking_code (agency_id, contact, created_at)`);

const hash = (id: string, code: string) => createHash('sha256').update(`${id}:${code}`).digest('hex');
const phoneKey = (v: string) => v.replace(/\D/g, '').slice(-10);
/** The address or number a code goes to: the email when there is one, otherwise the phone. */
export const contactKey = (input: { email?: string | null; phone?: string | null }) => (input.email?.trim() ? input.email.trim().toLowerCase() : input.phone ? phoneKey(input.phone) : '');

/** `demo`: a visitor of our own website who books a demo. */
const codeMail = (code: string, es: boolean, agency: string, demo: boolean): Mail => (es
  ? { lang: 'es', title: 'Confirme su correo electrónico', preview: 'Escriba este código para terminar su reserva. Vence en 10 minutos.', blocks: [text(demo ? 'Escriba este código para terminar de programar su demostración de SupportSync:' : `Escriba este código para terminar de programar su cita con ${agency}:`), { kind: 'code', code }, small('El código vence en 10 minutos.'), small('Si usted no pidió este código, puede ignorar este correo.')] }
  : { lang: 'en', title: 'Confirm your email address', preview: 'Enter this code to finish booking. It expires in 10 minutes.', blocks: [text(demo ? 'Enter this code to finish booking your SupportSync demo:' : `Enter this code to finish booking your appointment with ${agency}:`), { kind: 'code', code }, small('This code expires in 10 minutes.'), small('If you didn’t request this code, you can safely ignore this email.')] });

export async function sendBookingCode(agency: AgencyRow, pageId: string, input: { email?: string | null; phone?: string | null; language: 'en' | 'es' }): Promise<{ sent_to: string; channel: 'email' | 'sms' }> {
  const key = contactKey(input); const email = Boolean(input.email?.trim());
  if (!key || (!email && key.length < 10)) throw badRequest('Enter an email address or a phone number so we can reach you.');
  const at = now();
  const [recent] = await query<{ n: number }>(`select count(*)::int as n from booking_code where agency_id = $1 and contact = $2 and created_at > $3`, [agency.id, key, new Date(at.getTime() - 3_600_000)]);
  if (recent!.n >= 5) throw conflict('Too many codes were sent. Please wait an hour or call us.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await query<{ id: string }>(`insert into booking_code (agency_id, booking_page_id, contact, code_hash, expires_at, created_at) values ($1,$2,$3,'',$4,$5) returning id`, [agency.id, pageId, key, new Date(at.getTime() + 600_000), at]);
  await query(`update booking_code set code_hash = $2 where id = $1`, [row!.id, hash(row!.id, code)]);
  const es = input.language === 'es';
  await queueOutbox({ agencyId: agency.id, channel: email ? 'email' : 'sms', to: email ? input.email!.trim() : input.phone!, kind: 'booking_code', at, language: es ? 'es' : 'en', subject: email ? (es ? `Su código: ${code}` : `Your code: ${code}`) : null,
    body: email ? codeMail(code, es, agency.name, platformInfo(agency).company) : es ? `${code} es su código para programar con ${agency.name}. Vence en 10 minutos.` : `${code} is your ${agency.name} booking code. It expires in 10 minutes.` });
  return { sent_to: email ? key.replace(/^(.).*(@.*)$/, '$1…$2') : `…${key.slice(-4)}`, channel: email ? 'email' : 'sms' };
}

/** Refuses a booking whose code is missing, wrong, old or used. Five wrong tries end a code. */
export async function requireBookingCode(agency: AgencyRow, pageId: string, input: { email?: string | null; phone?: string | null; code?: string | null }): Promise<void> {
  const at = now();
  const [row] = await query<{ id: string; code_hash: string; attempts: number }>(`select id, code_hash, attempts from booking_code where agency_id = $1 and booking_page_id = $2 and contact = $3 and used_at is null and expires_at > $4 order by created_at desc limit 1`, [agency.id, pageId, contactKey(input), at]);
  if (!input.code?.trim()) throw badRequest('Enter the code we sent you.');
  if (!row || row.attempts >= 5) throw badRequest('This code has expired. Ask for a new one.');
  // The try is counted before the answer is known, and the code is used up in one step: guesses or bookings sent at the same moment can't share it.
  if (!(await query(`update booking_code set attempts = attempts + 1 where id = $1 and attempts < 5 and used_at is null returning id`, [row.id])).length) throw badRequest('This code has expired. Ask for a new one.');
  if (hash(row.id, input.code.trim()) !== row.code_hash) throw badRequest('That code is not right. Check it and try again.');
  if (!(await query(`update booking_code set used_at = $2 where id = $1 and used_at is null returning id`, [row.id, at])).length) throw badRequest('This code has expired. Ask for a new one.');
}
