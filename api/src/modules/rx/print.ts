// The printed or faxed copy of an approved prescription. It carries what 21 CFR 1306.05 asks for a controlled substance
// (date, the member's name and address, the medication, strength, quantity and directions, the prescriber's name, address and
// DEA number) and a line for the prescriber's own signature: a printed copy is signed by hand.
import { rgb } from 'pdf-lib';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { fold, pens } from '../meds/record.js';
import { amountText } from '../meds/rules.js';
import { phoneWords } from '../messaging/call-instead.js';
/** A number as people read it, (805) 555-0100; what is no number stays as typed. */
const tel = (v: unknown): string | null => (v ? phoneWords(String(v)) : null);

const us = (d: unknown) => { const x = d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : ''; return x ? `${x.slice(5, 7)}/${x.slice(8)}/${x.slice(0, 4)}` : ''; };
/** A paper that leaves the desk carries the address that stands for a confidential one. */
export const PRINTED_ADDRESS = ['street', 'unit', 'city', 'state', 'zip'].map((k) => `case when confidential_address is true then mailing_${k} else ${k} end as ${k}`).join(', ');
const line = (parts: unknown[]) => parts.filter(Boolean).join(', ');

export async function prescriptionPdf(ctx: Ctx, r: RecordRow): Promise<Buffer> {
  if (!r.approved_at || r.status === 'cancelled') throw badRequest('Only an approved prescription can be printed.');
  const A = ctx.agency.id;
  const [m] = await query<Record<string, string | null>>(`select first_name, last_name, date_of_birth::text as date_of_birth, ${PRINTED_ADDRESS} from o_member where agency_id = $1 and id = $2`, [A, r.member_id]);
  const [site] = r.site_id ? await query<Record<string, string | null>>(`select name, street, unit, city, state, zip, phone, fax from o_site where agency_id = $1 and id = $2`, [A, r.site_id]) : [];
  const [pharmacy] = r.pharmacy_id ? await query<Record<string, string | null>>(`select name, phone, fax, street, city, state, zip from o_rx_pharmacy where agency_id = $1 and id = $2`, [A, r.pharmacy_id]) : [];
  const unit = (await picklistOptions(A, 'med_unit')).find((o) => o.value === r.quantity_unit)?.label ?? '';
  // The pharmacy identifies the prescriber by these numbers: the NPI on the staff profile stands beside the license the prescription was approved with.
  const [who] = r.approved_by ? await query<{ npi: string | null }>(`select npi from staff_account where agency_id = $1 and user_id = $2`, [A, r.approved_by]) : [];
  const address = ctx.agency.address ?? {};
  const { doc, font, bold, safe } = await pens(); doc.setTitle(`Prescription ${String(r.number)}`);
  const page = doc.addPage([612, 792]); let y = 740;
  const write = (text: string, size = 11, strong = false) => { for (const part of fold(text, strong ? bold : font, size, 516, safe)) { page.drawText(part, { x: 48, y, size, font: strong ? bold : font, color: rgb(0.1, 0.1, 0.12) }); y -= size + 5; } };
  const gap = (n = 10) => { y -= n; };
  write(ctx.agency.legal_name ?? ctx.agency.name, 14, true);
  write(site ? line([site.name, site.street, site.unit, site.city, site.state, site.zip]) : line([address.street, address.city, address.state, address.zip]));
  write(line([tel(site?.phone ?? ctx.agency.phone), site?.fax ? `Fax ${tel(site.fax)}` : null]));
  write(`Prescriber: ${String(r.prescriber_name)}`);
  write(line([r.license_number ? `License ${String(r.license_number)}` : null, who?.npi ? `NPI ${who.npi}` : null, r.dea_number ? `DEA ${String(r.dea_number)}` : null]));
  gap();
  write(`Member: ${line([m?.last_name, m?.first_name])}`, 12, true);
  write(line([m?.date_of_birth ? `Born ${us(m.date_of_birth)}` : null, m?.street, m?.unit, m?.city, m?.state, m?.zip]));
  write(`Date written: ${us(r.written_on)}`);
  gap();
  write(line([String(r.name), r.strength]), 13, true);
  if (r.ingredients) write(`Ingredients: ${String(r.ingredients)}`);
  write(`Directions: ${String(r.directions)}`);
  write(`Quantity: ${amountText(Number(r.quantity), unit)}`);
  write(`Days’ supply: ${Number(r.days_supply)}`);
  write(`Refills: ${Number(r.refills)}`);
  if (r.earliest_fill_on) write(`Do not fill before: ${us(r.earliest_fill_on)}`, 11, true);
  if (r.daw) write('Dispense as written', 11, true);
  if (r.indication) write(`For: ${String(r.indication)}`);
  if (r.pharmacy_note) write(`Note to the pharmacist: ${String(r.pharmacy_note)}`);
  if (pharmacy) { gap(); write(`Pharmacy: ${line([pharmacy.name, pharmacy.street, pharmacy.city, pharmacy.state, pharmacy.zip, tel(pharmacy.phone), pharmacy.fax ? `Fax ${tel(pharmacy.fax)}` : null])}`); }
  gap(56); page.drawLine({ start: { x: 48, y: y + 14 }, end: { x: 360, y: y + 14 }, thickness: 0.8, color: rgb(0.1, 0.1, 0.12) });
  write('Prescriber’s handwritten signature'); write(`${String(r.number)}`, 9);
  return Buffer.from(await doc.save());
}
