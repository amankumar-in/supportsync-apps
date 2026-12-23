// What a person's own screens remember about them, kept with their account so it is the same on every device.
import { useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useMeta } from './meta';
import type { Meta } from './types';

/** One remembered answer. It is on screen at once and saved behind it; a save that fails only means it is not remembered. */
export function usePreference<T>(key: string): [T | undefined, (value: T) => void] {
  const { meta } = useMeta(); const client = useQueryClient();
  const set = (value: T) => {
    client.setQueryData<Meta>(['meta'], (m) => m && { ...m, membership: { ...m.membership, preferences: { ...m.membership.preferences, [key]: value } } });
    void api('/api/me/preferences', { method: 'PATCH', json: { [key]: value } }).catch(() => undefined);
  };
  return [meta.membership.preferences?.[key] as T | undefined, set];
}
