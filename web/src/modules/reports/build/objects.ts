// What a report can read: the agency's record types, and the sources only reports have (the audit trail), for this person.
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import type { ObjectDef } from '../../../lib/types';
import { opKind, OPS } from '../../../platform/FilterBuilder';
import type { ReportDefinition } from '../api';
import { pathInfo } from '../fields';

interface Sources { objects: ObjectDef[]; picklists: Record<string, Array<{ value: string; label: string }>>; /** What only reports work out for a record type, such as the last signed contact of a case. */ facts?: Record<string, ObjectDef['fields']> }
const NONE: Sources = { objects: [], picklists: {} };
export function useReportObjects() {
  const { meta, object, can } = useMeta(); const settings = useQuery({ queryKey: ['reports', 'settings'], queryFn: () => api<{ sources?: Sources }>('/api/reports/settings'), staleTime: 5 * 60_000 });
  const sources = settings.data?.sources ?? NONE;
  return useMemo(() => {
    const extra = new Map(sources.objects.map((o) => [o.key, o])); const mayRead = (permission: string) => extra.has(permission.replace(/\.view$/, '')) || can(permission);
    const full = <T extends ObjectDef | undefined>(o: T): T => (o && sources.facts?.[o.key] ? { ...o, fields: [...o.fields, ...sources.facts[o.key]!] } : o);
    return { getObject: (key: string) => extra.get(key) ?? full(object(key)), can: mayRead, lists: sources.picklists, objects: [...meta.objects.filter((o) => can(`${o.key}.view`)).map(full), ...sources.objects].sort((a, b) => a.plural.localeCompare(b.plural)), ready: settings.isFetched };
  }, [meta.objects, object, can, sources, settings.isFetched]);
}
export type ReportObjects = ReturnType<typeof useReportObjects>;

/** The first question of a field: "is any of" for a list, "is in" for a date. */
export function startOp(objects: ReportObjects, definition: Pick<ReportDefinition, 'object' | 'calcs' | 'buckets' | 'related'>, field: string): string {
  const info = pathInfo(objects.getObject, definition, field); if (!info) return 'contains';
  return (info.field ? OPS[opKind(info.field)] : info.kind === 'number' ? OPS.number : info.kind === 'date' ? OPS.date : info.kind === 'bucket' ? OPS.text : OPS.text)![0]!.value;
}
