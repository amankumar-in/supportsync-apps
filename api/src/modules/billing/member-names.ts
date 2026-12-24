// What a service is called for members: on the website, statements and the payment pages. Staff wording ("ECM phone or telehealth, non-clinical staff")
// never reaches a member. The names stand on the service code (Setup and rates, Codes); the standard codes come with names in English and Spanish.
// A superbill is for the member's insurer and keeps codes and official wording.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import type { Row } from './store.js';

export type Lang = 'en' | 'es';
type Name = [en: string, es: string];
const CARE: Name = ['Care management visit', 'Visita de coordinación de su atención']; const CALL: Name = ['Care management by phone or video', 'Coordinación de su atención por teléfono o video'];
const FIRST: Name = ['Outreach about our services', 'Contacto para informarle de nuestros servicios'];
const FIND: Name = ['Help finding housing', 'Ayuda para encontrar vivienda']; const KEEP: Name = ['Help keeping your housing', 'Ayuda para conservar su vivienda']; const REST: Name = ['Short-term housing after a hospital stay', 'Vivienda temporal después de una hospitalización'];
const BREAK: Name = ['Respite care, so your caregiver can rest', 'Cuidado de relevo para que descanse quien le cuida']; const DAY: Name = ['Day program: skills and activities', 'Programa diurno: habilidades y actividades']; const HOME: Name = ['Personal care and help at home', 'Cuidado personal y ayuda en el hogar'];
/** By code and first two modifiers, for the codes every agency starts with. */
const STANDARD: Record<string, Name> = {
  'G9008 U1': CARE, 'G9012 U2': CARE, 'G9008 U1 GQ': CALL, 'G9012 U2 GQ': CALL, 'G9008 U8': FIRST, 'G9012 U8': FIRST, 'G9008 U8 GQ': FIRST, 'G9012 U8 GQ': FIRST, G9007: ['Meeting of your care team', 'Reunión de su equipo de atención'],
  'H0043 U6': FIND, 'H2016 U6': FIND, 'H0044 U2': ['Housing deposit and move-in costs', 'Depósito y gastos de mudanza'], 'T2040 U6': KEEP, 'T2050 U6': KEEP, 'T2041 U6': KEEP, 'T2051 U6': KEEP,
  'T2033 U6': ['A place to recover after a hospital stay', 'Un lugar para recuperarse después del hospital'], 'H0043 U3': REST, 'H0044 U3': REST, 'H0045 U6': BREAK, 'S5151 U6': BREAK, 'S9125 U6': BREAK,
  'T2012 U6': DAY, 'T2014 U6': DAY, 'T2018 U6': DAY, 'T2020 U6': DAY, 'H2014 U6': DAY, 'H2038 U6': DAY, 'H2024 U6': DAY, 'H2026 U6': DAY,
  'T2038 U4': ['Help moving to an assisted living home', 'Ayuda para mudarse a una residencia asistida'], 'H2022 U5': ['Care in an assisted living home', 'Atención en una residencia asistida'], 'T2038 U5': ['Help moving back home', 'Ayuda para regresar a casa'], 'H0044 U5': ['Set-up costs for your home', 'Gastos para instalarse en su hogar'],
  'S5130 U6': HOME, 'T1019 U6': HOME, 'S5165 U6': ['Changes to make your home safer', 'Cambios para que su hogar sea más seguro'], 'S5170 U6': ['Meals made for your health needs', 'Comidas preparadas para sus necesidades de salud'],
  'S9452 U5': ['Nutrition class for one person', 'Clase de nutrición individual'], 'S9452 U6': ['Nutrition class in a group', 'Clase de nutrición en grupo'], 'S9470 U6': ['Nutrition checkup', 'Evaluación de nutrición'],
  'S9977 U4': ['Box of fruits and vegetables', 'Caja de frutas y verduras'], 'S9977 U5': ['Fruits and vegetables from a store', 'Frutas y verduras de una tienda'], 'S9977 U6': ['Groceries chosen for your health needs', 'Alimentos elegidos para sus necesidades de salud'], 'S9977 U7': ['Healthy groceries', 'Alimentos saludables'], 'S9977 U8': ['Healthy food from a food pharmacy', 'Alimentos saludables de una farmacia de alimentos'], 'S9977 U9': ['Vouchers for healthy food', 'Vales para alimentos saludables'],
  'H0014 U6': ['Sobering center stay', 'Estancia en un centro de sobriedad'], 'S5165 U5': ['Changes at home to help with asthma', 'Cambios en el hogar para ayudar con el asma'], 'T1016 U8': FIRST, 'T1016 U8 GQ': FIRST,
};
const key = (r: Row) => [r.code, r.modifier_1, r.modifier_2].filter(Boolean).join(' ');
export const standardMemberName = (r: Row): Name | null => STANDARD[key(r)] ?? null;

/** Fills the names of standard codes that have none, once a day. A name the agency wrote stays. */
export async function fillMemberNames(ctx: Ctx): Promise<void> {
  const open = await query<Row>(`select id, code, modifier_1, modifier_2 from o_service_code where agency_id = $1 and deleted_at is null and standard and (coalesce(member_name, '') = '' or coalesce(member_name_es, '') = '')`, [ctx.agency.id]);
  for (const r of open) { const name = standardMemberName(r); if (name) await query(`update o_service_code set member_name = coalesce(nullif(member_name, ''), $2), member_name_es = coalesce(nullif(member_name_es, ''), $3) where id = $1`, [r.id, ...name]); }
}

/** The rows of the code library that a charge stands for: those whose modifiers are all on the charge, the closest first; without one, every row of the code. */
export function codeRows(library: Row[], line: Row): { exact: Row | null; all: Row[] } {
  const on = new Set([line.modifier_1, line.modifier_2, line.modifier_3, line.modifier_4].filter(Boolean)); const all = library.filter((r) => r.code === line.service_code); const mods = (r: Row) => [r.modifier_1, r.modifier_2].filter(Boolean);
  const fits = all.filter((r) => mods(r).every((m) => on.has(m))).sort((a, b) => mods(b).length - mods(a).length); return { exact: fits[0] ?? null, all };
}
export const codeLibrary = (ctx: Ctx, codes: unknown[]): Promise<Row[]> => query<Row>(`select id, code, modifier_1, modifier_2, program_type, name, member_name, member_name_es from o_service_code where agency_id = $1 and deleted_at is null and code = any($2::text[]) order by standard desc nulls last, created_at`, [ctx.agency.id, [...new Set(codes.filter(Boolean).map(String))]]);

/** The member's words for each charge, by charge ID. Without a name of its own a service is called "Service": a staff name or a code is never shown. */
export async function memberServiceNames(ctx: Ctx, lines: Row[]): Promise<(id: unknown, lang?: Lang) => string> {
  const library = lines.length ? await codeLibrary(ctx, lines.map((l) => l.service_code)) : []; const names = new Map<string, Name>();
  for (const l of lines) { const row = codeRows(library, l).exact; const own = row ? standardMemberName(row) : null; const en = String(row?.member_name || own?.[0] || 'Service'); names.set(String(l.id), [en, String(row?.member_name_es || own?.[1] || (row?.member_name ? en : 'Servicio'))]); }
  return (id, lang = 'en') => names.get(String(id))?.[lang === 'es' ? 1 : 0] ?? (lang === 'es' ? 'Servicio' : 'Service');
}
