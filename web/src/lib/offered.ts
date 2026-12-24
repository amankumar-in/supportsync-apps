// Templates that are kept for other programs than the member's: a list to choose from leaves them out (Admin, on the template: Programs).
import { useQuery } from '@tanstack/react-query';
import { act } from './act';

export function useOtherPrograms(object: 'document_template' | 'task_template', about: { member_id?: string | null; episode_id?: string | null }, enabled = true): Set<string> {
  const q = useQuery({ queryKey: ['templates-for-other-programs', object, about.member_id ?? null, about.episode_id ?? null], enabled: enabled && Boolean(about.member_id || about.episode_id), queryFn: () => act<{ ids: string[] }>('list_templates_for_other_programs', { object, member_id: about.member_id ?? null, episode_id: about.episode_id ?? null }) });
  return new Set(q.data?.ids ?? []);
}
