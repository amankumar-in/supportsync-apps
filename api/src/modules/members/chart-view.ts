// Search inside one member's chart. Precedent: Epic Chart Search (one box over notes, forms and files, with the words around each hit).
// It answers only with what the person asking may open. Nothing is counted that is not shown.
import { timeOf } from '../../lib/agency-date.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyPicklists, getRecord, listRecords, resolveObject, restrictedSql } from '../../platform/engine.js';
import { allObjects } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { assistantScope } from '../assistant/scope.js';
import { visibleTo } from '../clinical/common.js';
import { readableAnswers, publishedForm } from '../clinical/forms.js';
import { renderContent } from '../clinical/notes.js';
import type { Answers } from '../clinical/forms-eval.js';
import { listDocuments } from '../documents/files.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in the form YYYY-MM-DD.');
const NOTE_TEXTS = ['shared_section', 'narrative', 'member_response', 'plan', 'participants'];

/** The words asked for, in lower case and without accents. Every word must be there; the beginning of a word is enough ("depress" finds "depression"). */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const searchWords = (q: string): string[] => [...new Set(plain(q).match(/[\p{L}\p{N}.]+/gu) ?? [])].slice(0, 8);
/** The words around the first hit, with each hit between [[ and ]]. Null when a word is missing. */
export function hit(text: string, words: string[]): string | null {
  // One character stands for one character, so that a place in the plain text is the same place in the original.
  const flat = [...text.replace(/\s+/g, ' ')]; const low = flat.map((c) => plain(c).charAt(0) || ' ').join('');
  const at = words.map((w) => { const m = new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').exec(low); return m ? m.index : -1; });
  if (!words.length || at.some((i) => i < 0)) return null;
  const from = Math.max(0, Math.min(...at) - 60); const to = Math.min(flat.length, from + 220);
  const marks = words.flatMap((w) => [...low.slice(from, to).matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\p{L}\\p{N}]*`, 'gu'))].map((m) => [m.index, m.index + m[0].length] as const)).sort((a, b) => a[0] - b[0]);
  let out = ''; let i = 0; for (const [a, b] of marks) { if (a < i) continue; out += `${flat.slice(from + i, from + a).join('')}[[${flat.slice(from + a, from + b).join('')}]]`; i = b; }
  return `${from ? '…' : ''}${out}${flat.slice(from + i, to).join('')}${to < flat.length ? '…' : ''}`.trim();
}

export interface ChartHit { kind: 'note' | 'form' | 'document'; id: string; title: string; on: string | null; by: string | null; snippet: string | null }
/** What the assistant finds goes to the AI provider, and restricted records never do, whoever asks. */
const toAi = () => Boolean(assistantScope());
const dayOf = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const label = (r: RecordRow, key: string) => (r._labels as Record<string, string> | undefined)?.[key] ?? null;
const about = async (ctx: Ctx, object: string, memberId: string, sort: string): Promise<RecordRow[]> => (ctx.can(`${object}.view`) ? visibleTo(ctx, (await listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: sort, dir: 'desc' }], pageSize: 5000 })).records).filter((r) => !toAi() || r.sensitive !== true) : []);

defineAction({
  name: 'search_chart', title: 'Search a chart', effect: 'read', permission: ['member.view'], description: 'Finds words in the notes, completed forms and documents of one member, newest first, with the text around each hit. Records this person may not open are left out.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), q: z.string().trim().min(2, 'Type at least two letters.').max(100).describe('One or more words. All of them must be in the record.'), kind: z.enum(['note', 'form', 'document']).optional().describe('Only notes, forms or documents. Left out: all three.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const words = searchWords(i.q); if (!words.length) throw fieldError('q', 'Type a word to search for.');
    const hits: ChartHit[] = []; const forms = new Map<string, Awaited<ReturnType<typeof publishedForm>>['definition'] | null>();
    const definition = async (id: unknown, version: unknown) => {
      const key = `${String(id)}:${String(version ?? '')}`; if (!forms.has(key)) forms.set(key, id ? (await publishedForm(ctx, String(id), version ? Number(version) : undefined)).definition : null); return forms.get(key) ?? null;
    };
    if (!i.kind || i.kind === 'note') {
      const types = new Map((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'note_type')?.options.map((o) => [o.value, o.label]));
      for (const n of await about(ctx, 'note', i.member_id, 'service_date')) {
        const def = await definition(n.template_form_id, n.template_version); const title = types.get(String(n.type)) ?? 'Note';
        const snippet = hit([title, n.number, ...NOTE_TEXTS.map((k) => n[k]), def && n.content ? renderContent(def, n.content as Answers) : null].filter(Boolean).map(String).join('. '), words);
        if (snippet) hits.push({ kind: 'note', id: n.id, title, on: dayOf(n.service_date), by: label(n, 'author_id'), snippet });
      }
    }
    if (!i.kind || i.kind === 'form') {
      for (const f of await about(ctx, 'form_response', i.member_id, 'created_at')) {
        const def = await definition(f.form_id, f.version); const snippet = def && hit([f.form_name, f.score_band, renderContent(def, await readableAnswers(ctx, def, (f.answers ?? {}) as Answers))].filter(Boolean).map(String).join('. '), words);
        if (snippet) hits.push({ kind: 'form', id: f.id, title: String(f.form_name ?? 'Form'), on: dayOf(f.administered_on ?? f.created_at), by: label(f, 'completed_by'), snippet });
      }
    }
    if ((!i.kind || i.kind === 'document') && ctx.can('document.view')) {
      const found = await listDocuments(ctx, { memberId: i.member_id, q: i.q, pageSize: 100, sort: 'created_at', dir: 'desc' });
      for (const d of found.documents) if (!toAi() || (d.sensitive as boolean | null) !== true) hits.push({ kind: 'document', id: d.id, title: String(d.name), on: dayOf(d.created_at), by: null, snippet: d.snippet });
    }
    hits.sort((a, b) => timeOf(b.on) - timeOf(a.on));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'member', recordId: i.member_id, summary: 'Searched the chart', ip: ctx.ip, userAgent: ctx.userAgent });
    return { hits: hits.slice(0, 200), more: hits.length > 200 };
  },
});
