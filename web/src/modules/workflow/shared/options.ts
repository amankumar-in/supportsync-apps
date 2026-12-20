// Everything the builders offer (record types and their fields, people, roles, action and trigger kinds). Loaded once and kept.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { BuilderOptions } from '../types';

export function useBuilderOptions(enabled = true) {
  return useQuery({ queryKey: ['workflow', 'builder-options'], queryFn: () => api<BuilderOptions>('/api/workflow/builder/options'), staleTime: 5 * 60_000, enabled });
}
