// Message templates on the web: their shape, their versions, and the words SupportSync uses for appointment messages.
import { useQuery } from '@tanstack/react-query';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import type { Tone } from '../../ui/Page';
import { act } from '../cards/data';
import type { Purpose } from './data';

export type TemplateRow = RecordRow & {
  name: string; channel: 'any' | 'secure' | 'sms' | 'email' | 'todo' | 'push'; team_id: string | null; purpose: Purpose; language: string | null; variant_of_id: string | null; folder: string | null; scope: string | null; subject: string | null; body: string; shortcut: string | null; todo_kind: string | null;
  used_for: string | null; approved: boolean | null; active: boolean | null; use_count: number | null;
};
export type VersionState = 'waiting' | 'scheduled' | 'approved' | 'returned' | 'replaced' | 'retired';
export interface Version {
  id: string; number: number; state: VersionState; subject: string | null; body: string; purpose: Purpose; written_by_name: string | null; written_at: string; decided_by_name: string | null; decided_at: string | null; note: string | null;
  translator_name: string | null; translator_qualification: string | null; counsel_name: string | null; longest: number | null; starts_on: string | null;
}
export interface Versions { versions: Version[]; offers: string[]; longest: { length: number; segments: number; wide: boolean; limit: number | null } | null; may_approve: boolean; written_by_me: boolean }
interface Words { sms: string; plain: string; subject: string; email: string }
export interface Overview { last: Array<{ template_id: string; state: 'waiting' | 'returned'; written_by_name: string | null; written_at: string; note: string | null }>; may_approve: boolean; standard: Array<{ used_for: string; en: Words; es: Words }> }

export const useTemplates = (enabled = true) => useQuery({ queryKey: ['records', 'message_template', 'all'], enabled, queryFn: async () => (await listRecords('message_template', { pageSize: 500, sort: [{ field: 'name', dir: 'asc' }] })).records as TemplateRow[] });
export const useTemplateOverview = (enabled = true) => useQuery({ queryKey: ['messaging', 'template-overview'], enabled, queryFn: () => act<Overview>('get_template_overview', {}) });
export const useTemplateVersions = (id: string | undefined) => useQuery({ queryKey: ['messaging', 'template-versions', id], enabled: Boolean(id), queryFn: () => act<Versions>('list_template_versions', { template_id: id }) });

export const CHANNEL_NAME: Record<string, string> = { any: 'Any channel', sms: 'Text message', email: 'Email', secure: 'Secure message', todo: 'Member to-do', push: 'Browser notification' };
/** Where the choices of "Sent automatically for" belong: a browser notification has its own. */
export const fitsChannel = (use: string, channel: string) => use.startsWith('push_') === (channel === 'push');
export interface Sample { shown: { subject: string | null; body: string; html: string | null; segments: number | null; characters: number | null }; checks: Array<{ key: string; label: string; ok: boolean; why: string | null }>; uses: Array<{ kind: string; name: string; to: string | null }>; test_to: string | null }
export const useSample = (id: string | undefined, draft: boolean, stamp: string) => useQuery({ queryKey: ['messaging', 'template-sample', id, draft, stamp], enabled: Boolean(id), queryFn: () => act<Sample>('preview_message_template', { template_id: id, draft }) });
/** Wording that leaves by text or email, and every translation, needs approval. */
export const needsApproval = (t: Pick<TemplateRow, 'channel' | 'variant_of_id'>) => Boolean(t.variant_of_id) || ['sms', 'email', 'any', 'push'].includes(t.channel);
/** Where one template stands, in one word. */
export function standing(t: TemplateRow, overview: Overview | undefined): { tone: Tone; label: string } {
  if (t.active === false) return { tone: 'none', label: 'Not in use' };
  const last = overview?.last.find((v) => v.template_id === t.id)?.state;
  if (last === 'waiting') return { tone: 'warn', label: 'Waiting for approval' };
  if (last === 'returned' && !t.approved) return { tone: 'bad', label: 'Returned' };
  if (t.approved) return { tone: 'good', label: 'Approved' };
  return needsApproval(t) ? { tone: 'warn', label: 'Not approved' } : { tone: 'good', label: 'In use' };
}
export const STATE: Record<VersionState, { tone: Tone; label: string }> = { waiting: { tone: 'warn', label: 'Waiting for approval' }, scheduled: { tone: 'info', label: 'Approved for later' }, approved: { tone: 'good', label: 'In use' }, returned: { tone: 'bad', label: 'Returned' }, replaced: { tone: 'none', label: 'Replaced' }, retired: { tone: 'none', label: 'Approval withdrawn' } };
