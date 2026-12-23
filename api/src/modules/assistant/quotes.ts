// A field for the member's own words holds what the member said, not a summary of it. When the assistant fills one, the server looks the words up: in quotation
// marks in a note, in a message the member wrote, or in what the person told the assistant. Anything else is refused, and the field stays empty.
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import { assistantScope } from './scope.js';

const flat = (s: string): string => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').replace(/[\s.,;!?…]+$/, '').trim();
const marked = (s: string): string[] => [...s.matchAll(/[“"]([^”"]{2,})[”"]/g)].map((m) => m[1]!);

export async function refuseSummaries(agencyId: string, memberId: unknown, fields: Array<{ label: string; text: unknown }>): Promise<void> {
  const scope = assistantScope(); const filled = fields.filter((f): f is { label: string; text: string } => typeof f.text === 'string' && f.text.trim() !== ''); if (!scope || !filled.length) return;
  const notes = memberId ? await query<{ t: string | null }>(`select concat_ws(E'\n', narrative, member_response, plan, content::text) as t from o_note where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId]) : [];
  const written = memberId ? await query<{ t: string }>(`select m.body as t from msg_message m where m.agency_id = $1 and m.direction = 'in' and m.author_ref_id = $2 and m.deleted_at is null`, [agencyId, memberId]) : [];
  const told = await query<{ t: string | null }>(`select x.message->>'content' as t from assistant_message x join assistant_run r on r.conversation_id = x.conversation_id where r.id = $1 and x.message->>'role' = 'user'`, [scope.runId]);
  const said = [...notes.flatMap((n) => marked((n.t ?? '').replace(/\\"/g, '"'))), ...written.map((w) => w.t), ...told.map((w) => w.t ?? '')].map(flat);
  for (const f of filled) {
    // Several quotes may stand side by side; each one is looked up.
    const parts = marked(f.text); const each = (parts.length ? parts : f.text.split(/\n+/)).map(flat).filter(Boolean);
    if (!each.every((q) => said.some((s) => s.includes(q)))) throw badRequest(`“${f.label}” holds only the member’s own words. Use a quote from a note or a message, or leave it empty and ask.`);
  }
}
