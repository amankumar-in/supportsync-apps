// The blanks of consent wording ("[DATE OF THE NOTICE]"), asked one by one. What the agency's own records already say is filled in; for the rest
// the administrator gets a question with a proposed answer to keep or change. Nobody has to look for square brackets in a long text.
// Precedent: DocuSign templates and Clio document automation, which ask for the open values of a template in one short form.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { count } from '../../lib/words.js';
import { isEcmType } from '../casework/program-rules.js';
import { visitSettings } from '../visits/settings.js';
import type { Texts } from './standard.js';

type Language = 'english' | 'spanish';
type Pair = Record<Language, string>;
export interface Blank {
  /** As it stands in the text, with its brackets. */ blank: string; label: string; date: boolean;
  /** The line it stands in, with the blank as "…". */ line: string;
  /** What the agency's records say, or a proposal to keep or change. */ start: string; known: boolean;
}
interface Kind extends Pair { label: string; date?: boolean; propose?: Pair }

const KINDS: Record<string, Kind> = {
  fees: { english: 'FEES OR CONDITIONS, OR “THERE IS NO FEE”', spanish: 'CARGOS O CONDICIONES, O “NO HAY NINGÚN CARGO”', label: 'Fee for changing back to paper', propose: { english: 'There is no fee', spanish: 'No hay ningún cargo' } },
  copies: { english: 'FEE FOR PAPER COPIES, OR “THERE IS NO FEE”', spanish: 'CARGO POR COPIAS EN PAPEL, O “NO HAY NINGÚN CARGO”', label: 'Fee for paper copies', propose: { english: 'There is no fee', spanish: 'No hay ningún cargo' } },
  service: { english: 'ENHANCED CARE MANAGEMENT OR COMMUNITY SUPPORTS SERVICE', spanish: 'SERVICIO DE ADMINISTRACIÓN DE LA ATENCIÓN MEJORADA O APOYOS COMUNITARIOS', label: 'Service', propose: { english: 'Enhanced Care Management', spanish: 'Administración de Cuidados Mejorada' } },
  says_no: { english: 'WHAT HAPPENS TO OTHER MEDI-CAL SERVICES IF THE MEMBER SAYS NO', spanish: 'QUÉ PASA CON OTROS SERVICIOS DE MEDI-CAL SI EL MIEMBRO DICE QUE NO', label: 'Other Medi-Cal services if the member says no', propose: { english: 'If I say no, my other Medi-Cal services stay the same.', spanish: 'Si digo que no, mis otros servicios de Medi-Cal siguen igual.' } },
  examples: { english: 'EXAMPLES', spanish: 'EJEMPLOS', label: 'Examples of limits of telehealth', propose: { english: 'the video or sound may stop working, and some exams can only be done in person', spanish: 'el video o el sonido pueden fallar, y algunos exámenes solo se pueden hacer en persona' } },
  notice: { english: 'DATE OF THE NOTICE', spanish: 'FECHA DEL AVISO', label: 'Date of the privacy notice', date: true },
  purpose: { english: 'PURPOSE', spanish: 'PROPÓSITO', label: 'Why visits are recorded', propose: { english: 'to write complete and correct notes about your care', spanish: 'para escribir notas completas y correctas sobre su atención' } },
  roles: { english: 'ROLES', spanish: 'PUESTOS', label: 'Who can see or hear the recording', propose: { english: 'your care team and their supervisor', spanish: 'su equipo de cuidado y su supervisor' } },
  keep: { english: 'RETENTION PERIOD', spanish: 'PLAZO', label: 'How long the recording is kept', propose: { english: 'until the note about the visit is signed', spanish: 'hasta que se firme la nota de la visita' } },
};
const kindOf = (blank: string, language: Language): [string, Kind] | undefined => Object.entries(KINDS).find(([, k]) => `[${k[language]}]` === blank);

/** A blank is written in capitals between square brackets. */
export const blanksIn = (texts: Texts): string[] => [...new Set(Object.values(texts).flatMap((t) => t.match(/\[[\p{Lu}][^\]\p{Ll}]{2,}\]/gu) ?? []))];

const longDate = (day: string): Pair => {
  const at = new Date(`${day}T12:00:00Z`); const say = (locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(at); return { english: say('en-US'), spanish: say('es-US') };
};
const SERVICES: Record<'ecm' | 'cs', Pair> = { ecm: { english: 'Enhanced Care Management', spanish: 'Administración de la Atención Mejorada' }, cs: { english: 'Community Supports', spanish: 'Apoyos Comunitarios' } };

/** What the agency has on record: the services it runs, the notice it has in effect and how long it keeps recordings. */
export async function knownBlanks(agency: Pick<AgencyRow, 'id' | 'settings'>): Promise<Record<string, Pair>> {
  // The state's model consent says to fill its example and change nothing else: our standard one stands there from the start, so no script is read with a placeholder.
  const out: Record<string, Pair> = { examples: KINDS.examples!.propose! };
  const programs = await query<{ type: string | null }>(`select distinct type from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active'`, [agency.id]);
  const runs = [programs.some((p) => isEcmType(p.type)) && SERVICES.ecm, programs.some((p) => p.type === 'cs') && SERVICES.cs].filter((s): s is Pair => Boolean(s));
  if (runs.length) out.service = { english: runs.map((s) => s.english).join(' and '), spanish: runs.map((s) => s.spanish).join(' y ') };
  const [notice] = await query<{ day: string }>(`select effective_on::text as day from o_policy where agency_id = $1 and deleted_at is null and status = 'active' and effective_on is not null and name ~* 'notice of privacy|privacy notice|privacy practices' order by effective_on desc limit 1`, [agency.id]);
  if (notice) out.notice = longDate(notice.day);
  // A rule of one program or note type is not the agency's answer for everybody.
  const rules = visitSettings(agency as AgencyRow).capture.keep.filter((r) => !r.program && !r.noteType); const audio = rules.find((r) => r.what === 'audio'); const text = rules.find((r) => r.what === 'transcript');
  if (audio && text) {
    const english = (r: typeof audio) => `${count(r.days, 'day')} after ${r.from === 'signed' ? 'the note is signed' : 'the visit'}`; const spanish = (r: typeof audio) => `${r.days} ${r.days === 1 ? 'día' : 'días'} después de ${r.from === 'signed' ? 'firmar la nota' : 'la visita'}`;
    out.keep = audio.days === text.days && audio.from === text.from ? { english: english(audio), spanish: spanish(audio) } : { english: `the sound for ${english(audio)}, the written text for ${english(text)}`, spanish: `el sonido, ${spanish(audio)}; el texto escrito, ${spanish(text)}` };
  }
  return out;
}

const plainWords = (blank: string) => { const w = blank.slice(1, -1).toLowerCase().replace(/medi-cal/g, 'Medi-Cal'); return w.charAt(0).toUpperCase() + w.slice(1); };
/** Each blank of a text as a question, in the order of the text. */
export function blankQuestions(texts: Texts, language: Language, known: Record<string, Pair>): Blank[] {
  return blanksIn(texts).map((blank) => {
    const [key, kind] = kindOf(blank, language) ?? []; const line = Object.values(texts).flatMap((t) => t.split('\n')).find((l) => l.includes(blank)) ?? '';
    // Only the sentence around the blank, without the marks of a list or heading.
    const around = line.replace(/^\s*(?:[-*#]+|\w{1,2}\.)\s+/, '').replaceAll(blank, '…').split(/(?<=[.?!])\s+/).find((s) => s.includes('…')) ?? '';
    const said = around.replace(/\{\{\s*agency\.name[^}]*\}\}/g, language === 'spanish' ? 'la agencia' : 'the agency').trim();
    return { blank, label: kind?.label ?? plainWords(blank), date: kind?.date === true, line: /\p{L}/u.test(said) ? said : '', start: kind?.date ? '' : known[key ?? '']?.[language] ?? kind?.propose?.[language] ?? '', known: Boolean(key && known[key]) };
  });
}

/** What was typed, as it is printed. A date becomes words. */
export const printed = (blank: string, language: Language, text: string): string => (kindOf(blank, language)?.[1].date && /^\d{4}-\d{2}-\d{2}$/.test(text) ? longDate(text)[language] : text);
/** The same answer in Spanish, when it is a proposal of ours, a fact on record or a date. Words somebody typed are for a translator. */
export function inSpanish(answers: Record<string, string>, known: Record<string, Pair>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [blank, text] of Object.entries(answers)) {
    const [key, kind] = kindOf(blank, 'english') ?? []; if (!key || !kind) continue;
    const same = [known[key], kind.propose].find((p) => p?.english === text)?.spanish ?? (kind.date && /^\d{4}-\d{2}-\d{2}$/.test(text) ? longDate(text).spanish : null);
    if (same) out[`[${kind.spanish}]`] = same;
  }
  return out;
}
export const knownAnswers = (known: Record<string, Pair>, language: Language): Record<string, string> => Object.fromEntries(Object.entries(known).map(([key, pair]) => [`[${KINDS[key]![language]}]`, pair[language]]));
/** Puts the answers into any value that holds texts. */
export function fillIn<T>(value: T, answers: Record<string, string>): T {
  if (typeof value === 'string') return Object.entries(answers).reduce<string>((t, [blank, text]) => t.replaceAll(blank, () => text), value) as T;
  if (Array.isArray(value)) return value.map((v) => fillIn(v, answers) as unknown) as T;
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, answers) as unknown])) as T : value;
}
