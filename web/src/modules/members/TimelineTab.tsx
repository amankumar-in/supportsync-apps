// The member's whole story: everything that happened on the member and on every record linked to them, newest
// first, in the agency's time zone, filterable by kind, with each entry linked to its record.
import { useInfiniteQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Select, Skeleton, Tag, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { recordPath } from '../../platform/FieldValue';

interface Entry { id: string; at: string; object: string; objectLabel: string; recordId: string; recordLabel: string | null; action: string; summary: string | null; reason: string | null; userName: string | null }

const FILTERS: Array<{ value: string; label: string; objects: string[] }> = [
  { value: 'intake', label: 'Referrals and eligibility', objects: ['referral', 'eligibility_check', 'coverage'] },
  { value: 'care', label: 'Episodes and care', objects: ['episode', 'outreach_attempt', 'form_response', 'care_plan', 'transition_event', 'referral_out', 'diagnosis', 'medication', 'allergy'] },
  { value: 'visits', label: 'Visits and notes', objects: ['calendar_event', 'note', 'review_item'] },
  { value: 'tasks', label: 'Tasks', objects: ['task'] },
  { value: 'documents', label: 'Documents and consents', objects: ['document', 'consent', 'disclosure', 'signature_request'] },
  { value: 'billing', label: 'Authorizations and billing', objects: ['authorization', 'service_line', 'claim', 'work_item'] },
  { value: 'member', label: 'Member details', objects: ['member', 'member_contact'] },
];
const COLOR: Record<string, string> = { referral: 'blue', eligibility_check: 'cyan', coverage: 'cyan', episode: 'purple', outreach_attempt: 'gold', calendar_event: 'geekblue', note: 'green', task: 'default', authorization: 'orange', service_line: 'volcano', claim: 'volcano', message: 'magenta' };

export function TimelineTab({ member }: { member: RecordRow }) {
  const { meta } = useMeta();
  const [kinds, setKinds] = useState<string[]>([]);
  const objects = kinds.flatMap((k) => FILTERS.find((f) => f.value === k)?.objects ?? []);
  const query = useInfiniteQuery({
    queryKey: ['member-timeline', member.id, objects.join(',')],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ entries: Entry[]; more: boolean }>(`/api/members/${member.id}/timeline?${new URLSearchParams({ ...(pageParam ? { before: pageParam } : {}), ...(objects.length ? { objects: objects.join(',') } : {}) })}`),
    getNextPageParam: (last) => (last.more ? last.entries.filter((e) => e.object !== 'message').at(-1)?.at ?? null : null),
  });
  const tz = meta.agency.timezone;
  const day = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
  const time = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const entries = (query.data?.pages ?? []).flatMap((p) => p.entries);
  return (
    <div className="mb-timeline">
      <div className="mb-timeline-bar">
        <Select mode="multiple" allowClear placeholder="Everything" value={kinds} onChange={setKinds} options={FILTERS.map((f) => ({ value: f.value, label: f.label }))} className="mb-timeline-filter" aria-label="Show" maxTagCount="responsive" />
        <Typography.Text type="secondary">Times in {new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value}</Typography.Text>
      </div>
      {query.isPending ? <Skeleton active /> : query.error ? <Alert type="error" showIcon title="The timeline could not be loaded." /> : entries.length === 0 ? <Empty description="Nothing recorded yet." /> : (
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
                <div className="mb-entry-text">{e.summary}{e.reason ? <Typography.Text type="secondary"> · {e.reason}</Typography.Text> : null}{e.userName ? <Typography.Text type="secondary"> · {e.userName}</Typography.Text> : null}</div>
              </div>
            ),
          };
        })} />
      )}
      {query.hasNextPage && <Button onClick={() => void query.fetchNextPage()} loading={query.isFetchingNextPage}>Show earlier</Button>}
    </div>
  );
}
