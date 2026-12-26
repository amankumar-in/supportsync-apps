// A note as one page of parts (ui/document/parts.ts): goals first, then the words, then the next steps. Each piece of text belongs to a field of the note
// or to an answer of its template; everything that is not running text stands between them as a control. Built from the record, never kept as a page.
import type { JSONContent } from '@tiptap/core';
import { tr, type FormDefinition, type FormEvaluation, type FormField } from '../forms-eval';
import type { NoteRow, NoteWords } from './data';

export const partKey = (noteId: string, field: string) => `note:${noteId}:${field}`;
export const fieldOf = (key: string) => key.split(':')[2] ?? '';
export const fromPlain = (text: string | null | undefined): JSONContent[] => (text ?? '').replace(/\r\n/g, '\n').split('\n').map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' }));
/** The words of a part as the record keeps them. The server decides; this is for what the page itself asks while someone types. */
export function plainOf(blocks: JSONContent[]): string {
  const inline = (n: JSONContent): string => (n.type === 'hardBreak' ? '\n' : n.type === 'text' ? n.text ?? '' : (n.content ?? []).map(inline).join(''));
  const lines = (n: JSONContent): string[] => (n.type === 'bulletList' || n.type === 'orderedList' ? (n.content ?? []).map((item, i) => `${n.type === 'orderedList' ? `${i + 1}.` : '-'} ${inline(item)}`) : n.type === 'tableRow' ? [(n.content ?? []).map((c) => inline(c).trim()).join(' | ')] : n.type === 'table' || n.type === 'blockquote' ? (n.content ?? []).flatMap(lines) : [inline(n)]);
  return blocks.flatMap(lines).join('\n').replaceAll('\u200b', '').replace(/[ \t]+$/gm, '').trim();
}
/** Empty lines at the end are room to write, not part of what is read. */
export const trimmed = (blocks: JSONContent[]): JSONContent[] => { const out = [...blocks]; while (out.length > 1 && out.at(-1)!.type === 'paragraph' && !out.at(-1)!.content?.length) out.pop(); return out; };
export const plainField = (note: NoteRow, field: string): string => { const [name, key] = field.split('.') as [string, string?]; const v = key ? (note.content ?? {})[key] : note[name]; return typeof v === 'string' ? v : ''; };

const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
/** Running text that has its own place on the page. A restricted answer keeps its field, which says that it is restricted. */
const isWords = (f: FormField) => f.type === 'long_text' && !f.sensitive && !f.readOnly && !f.wordingPending;
export const templateHas = (def: FormDefinition | null, key: string) => Boolean(def?.pages.some((p) => p.sections.some((s) => s.fields.some((f) => f.key === key))));

export interface NoteLook { edit: boolean; /** A draft on screen, also one this person only reads: the text first, then the facts of the contact. */ draft?: boolean; template: FormDefinition | null; evaluation: FormEvaluation | null; /** The plan is a section only when it is used or asked for. */ plan: boolean; comments: Set<string>; /** A file was taken off this note. */ removed?: boolean }
const tidy = (blocks: JSONContent[], open: Set<string>): JSONContent[] => blocks.map((b) => ({ ...b, ...(b.marks ? { marks: b.marks.filter((m) => m.type !== 'comment' || open.has(String(m.attrs?.id))) } : {}), ...(b.content ? { content: tidy(b.content, open) } : {}) }));

export function noteDoc(note: NoteRow, words: NoteWords, look: NoteLook, /** What this window typed since the page came. */ typed: (field: string) => JSONContent[] | undefined): JSONContent {
  const out: JSONContent[] = []; const { edit, template, evaluation } = look;
  const slot = (kind: string, id = '') => out.push({ type: 'slot', attrs: { kind, id } });
  const part = (field: string, o: { look?: 'own' | 'text'; hint?: string } = {}) => {
    const key = partKey(note.id, field); const kept = words.parts[key];
    out.push({ type: 'part', attrs: { key, look: o.look ?? 'text', line: false, hint: o.hint ?? '', before: '' }, content: typed(field) ?? (edit ? (x: JSONContent[]) => x : trimmed)(kept ? tidy(kept, look.comments) : fromPlain(plainField(note, field))) });
  };
  const has = (field: string) => text(plainField(note, field));
  const goals = () => { if (note.member_id && (edit || (note.goal_links ?? []).length)) { slot('h', 'Care plan goals addressed'); slot('goals'); } };
  // While the note is written its text leads: the facts of the contact and what was done follow the first text, then the goals. A note that is
  // read keeps the facts in its head (NotePaper.tsx) and the goals on top.
  const first = edit || Boolean(look.draft); let placed = !first; const afterText = () => { if (placed) return; placed = true; slot('details'); slot('done'); goals(); };
  if (!first) goals();
  if (note.shared_section) { slot('h', 'Shared group section'); slot('shared'); }
  if (template) {
    for (const page of template.pages) {
      if (evaluation?.pages.find((p) => p.key === page.key)?.reachable === false) continue;
      for (const section of page.sections) {
        const fields = section.fields.filter((f) => evaluation?.visible[f.key] !== false); if (!fields.length) continue;
        const title = tr(section.title) || (template.pages.length > 1 ? tr(page.title) : ''); const only = fields.length === 1 && isWords(fields[0]!) && (!title || title === tr(fields[0]!.label));
        if (title && !only) slot('h', title); if (section.description) slot('say', tr(section.description));
        let run: string[] = []; const flush = () => { if (run.length) slot('fields', run.join(' ')); run = []; };
        for (const f of fields) {
          if (!isWords(f)) { run.push(f.key); continue; }
          flush(); slot(only ? 'words' : 'question', f.key); if (edit || has(`content.${f.key}`)) part(`content.${f.key}`, { hint: tr(f.placeholder) || 'Type here' }); else slot('none', 'Not answered');
          afterText();
        }
        flush();
      }
    }
  } else {
    if (edit || has('narrative') || !note.shared_section) { slot('text', 'narrative'); if (edit || has('narrative')) part('narrative', { hint: 'What happened, what you saw and what you did' }); else slot('none', 'Not recorded'); }
    afterText();
    if (edit || has('member_response')) { slot('text', 'member_response'); part('member_response', { look: 'own', hint: 'What the member said, in their own words' }); if (edit) slot('own'); }
  }
  afterText();
  if (!templateHas(template, 'plan') && (look.plan || has('plan'))) { slot('text', 'plan'); part('plan', { hint: 'What was agreed for the time until the next contact' }); }
  if (edit || (note.next_steps ?? []).length) { slot('h', 'Next steps'); slot('steps'); }
  if (edit || look.removed || (note.attached ?? []).length) { if (look.removed || (note.attached ?? []).length) slot('h', 'Attached'); slot('attached'); }
  if (note.visit_id) { slot('h', 'Telehealth visit'); slot('visit'); }
  return { type: 'doc', content: out };
}
