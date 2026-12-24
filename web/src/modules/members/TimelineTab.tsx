// The member's whole story: everything that happened on the member and on every record linked to them, newest
// first, in the agency's time zone, filterable by kind, with each entry linked to its record.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Grid, Input, Select, Skeleton, Tag, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { recordPath } from '../../platform/FieldValue';
import { DateInput } from '../../platform/FieldInput';

interface Entry { id: string; at: string; object: string; objectLabel: string; recordId: string; recordLabel: string | null; action: string; summary: string | null; reason: string | null; userName: string | null; source?: string | null }

const FILTERS: Array<{ value: string; label: string; objects: string[] }> = [
  { value: 'intake', label: 'Referrals and eligibility', objects: ['referral', 'eligibility_check', 'coverage'] },
  { value: 'care', label: 'Episodes and care', objects: ['episode', 'outreach_attempt', 'form_response', 'care_plan', 'transition_event', 'referral_out', 'resource_share', 'diagnosis', 'medication', 'allergy', 'plan_form', 'clinical_order', 'med_order'] },
  { value: 'visits', label: 'Visits and notes', objects: ['calendar_event', 'note', 'review_item'] },
  { value: 'tasks', label: 'Tasks', objects: ['task'] },
  { value: 'documents', label: 'Documents and consents', objects: ['document', 'consent', 'disclosure', 'signature_request'] },
  { value: 'billing', label: 'Authorizations and billing', objects: ['authorization', 'service_line', 'claim', 'work_item'] },
  { value: 'grievance', label: 'Grievances and appeals', objects: ['grievance'] },
  { value: 'member', label: 'Member details', objects: ['member', 'member_contact'] },
];
const COLOR: Record<string, string> = { referral: 'blue', eligibility_check: 'cyan', coverage: 'cyan', episode: 'purple', outreach_attempt: 'gold', calendar_event: 'geekblue', note: 'green', task: 'default', authorization: 'orange', service_line: 'volcano', claim: 'volcano', message: 'magenta' };

export function TimelineTab({ member }: { member: RecordRow }) {
  const phone = !Grid.useBreakpoint().md;
  const { meta } = useMeta();
  const [kinds, setKinds] = useState<string[]>([]);
  const objects = kinds.flatMap((k) => FILTERS.find((f) => f.value === k)?.objects ?? []);
  const [only, setOnly] = useState<{ episode?: string; from?: string; to?: string; staff?: string; q?: string }>({});
  const set = (patch: typeof only) => setOnly((now) => Object.fromEntries(Object.entries({ ...now, ...patch }).filter(([, v]) => v)));
  const episodes = useQuery({ queryKey: ['member-timeline-cases', member.id], queryFn: () => listRecords('episode', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 50 }) });
  const [names, setNames] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const query = useInfiniteQuery({
    queryKey: ['member-timeline', member.id, objects.join(','), only],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ entries: Entry[]; more: boolean }>(`/api/members/${member.id}/timeline?${new URLSearchParams({ ...only, ...(pageParam ? { before: pageParam } : {}), ...(objects.length ? { objects: objects.join(',') } : {}) })}`),
    getNextPageParam: (last) => (last.more ? last.entries.filter((e) => e.object !== 'message').at(-1)?.at ?? null : null),
  });
  const tz = meta.agency.timezone;
  const day = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
  const time = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const entries = (query.data?.pages ?? []).flatMap((p) => p.entries);
  // The staff to choose from are those seen in the list; a choice stays while the list is narrowed to them.
  const seen = [...new Set([...names, ...entries.flatMap((e) => (e.userName ? [e.userName] : []))])].sort();
  if (seen.length !== names.length) setNames(seen);
  const kindPick = <Select mode="multiple" allowClear placeholder="Everything" value={kinds} onChange={setKinds} options={FILTERS.map((f) => ({ value: f.value, label: f.label }))} className="mb-timeline-filter" aria-label="Filter" maxTagCount="responsive" />;
  return (
    <div className="mb-timeline">
      <div className="mb-timeline-bar">
        {!phone && kindPick}
        <Input.Search allowClear placeholder="Search the timeline" aria-label="Search the timeline" onSearch={(q) => set({ q: q.trim() })} className="mb-timeline-search" />
        <Button type="text" aria-expanded={more} onClick={() => { if (more) set({ episode: '', staff: '', from: '', to: '' }); setMore(!more); }}>{phone ? `${more ? 'Hide filters' : 'Filter'}${kinds.length ? ` (${kinds.length})` : ''}` : more ? 'Fewer filters' : 'More filters'}</Button>
        {more && <>
        {phone && kindPick}
        {(episodes.data?.records.length ?? 0) > 1 && <Select allowClear placeholder="Any case" aria-label="Program and case" value={only.episode} onChange={(episode) => set({ episode })} className="mb-timeline-pick" options={episodes.data!.records.map((r) => ({ value: r.id, label: [r._labels?.program_id, String(r.number)].filter(Boolean).join(', ') }))} />}
        <Select allowClear showSearch placeholder="Anybody" aria-label="Staff member" value={only.staff} onChange={(staff) => set({ staff })} className="mb-timeline-pick" options={seen.map((n) => ({ value: n, label: n }))} />
        <DateInput aria-label="From" placeholder="From" className="mb-timeline-pick" allowClear value={only.from} onChange={(from) => set({ from: from ?? '' })} />
        <DateInput aria-label="To" placeholder="To" className="mb-timeline-pick" allowClear value={only.to} onChange={(to) => set({ to: to ?? '' })} />
        </>}
        <Typography.Text type="secondary">Times in {new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value}</Typography.Text>
      </div>
      {query.isPending ? <Skeleton active /> : query.error ? <Alert type="error" showIcon title="Timeline could not be loaded." /> : entries.length === 0 ? <Empty description={Object.keys(only).length || objects.length ? 'No entries match' : 'No entries yet'} /> : (
        <Timeline items={entries.map((e, i) => {
          const d = day(e.at); const header = i === 0 || day(entries[i - 1]!.at) !== d ? d : null;
          return {
            key: e.id, color: COLOR[e.object] ?? 'gray',
            content: (
              <div className="mb-entry">
                {header && <Typography.Text strong className="mb-day">{header}</Typography.Text>}
                <div className="mb-entry-line">
                  <Typography.Text type="secondary" className="mb-time">{time(e.at)}</Typography.Text>
                  <Tag color={COLOR[e.object]}>{e.objectLabel}</Tag>
                  {e.object !== 'message' && e.object !== 'member' ? <Link to={recordPath(e.object, e.recordId)}>{e.recordLabel || e.objectLabel}</Link> : <span>{e.recordLabel ?? ''}</span>}
                </div>
                <div className="mb-entry-text">{e.summary}{e.reason ? <Typography.Text type="secondary"> · {e.reason}</Typography.Text> : null}{e.userName ? <Typography.Text type="secondary"> · {e.userName}</Typography.Text> : null}{e.source && e.source !== 'Message' ? <Typography.Text type="secondary"> · {e.source}</Typography.Text> : null}</div>
              </div>
            ),
          };
        })} />
      )}
      {query.hasNextPage && <Button onClick={() => void query.fetchNextPage()} loading={query.isFetchingNextPage}>Show earlier</Button>}
    </div>
  );
}
