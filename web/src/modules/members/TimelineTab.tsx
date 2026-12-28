// The member's whole story: everything that happened on the member and on every record linked to them, newest
// first, by month and day in the agency's time zone, with each entry linked to its record. Precedent, looked at on Mobbin on 2026-12-28: Zoho CRM's timeline of a contact, Monarch (rows under their day).
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, zoned } from '../../lib/format';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { recordPath } from '../../platform/FieldValue';
import { DateInput } from '../../platform/FieldInput';
import { Chips, Leaf, Rows, type RowItem } from '../../ui/Cards';
import { searchBox } from '../../ui/Choose';
import { Icon, type IconName } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import '../../styles/member-papers.css';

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
const ICON: Record<string, IconName> = { referral: 'referrals', eligibility_check: 'shield', coverage: 'shield', episode: 'briefcase', outreach_attempt: 'phone', calendar_event: 'calendar', note: 'note', review_item: 'check', task: 'tasks', authorization: 'seal', service_line: 'billing', claim: 'billing', work_item: 'billing', message: 'chat', form_response: 'assessment', care_plan: 'target', transition_event: 'swap', referral_out: 'referrals', resource_share: 'referrals', diagnosis: 'heart', medication: 'pill', med_order: 'pill', allergy: 'warning', plan_form: 'file', clinical_order: 'flask', document: 'file', consent: 'signature', signature_request: 'signature', disclosure: 'send', grievance: 'flag', member: 'person', member_contact: 'group' };

export function TimelineTab({ member }: { member: RecordRow }) {
  const { meta } = useMeta();
  const [kinds, setKinds] = useState<string[]>([]);
  const objects = kinds.flatMap((k) => FILTERS.find((f) => f.value === k)?.objects ?? []);
  const [only, setOnly] = useState<{ episode?: string; from?: string; to?: string; staff?: string; q?: string }>({});
  const set = (patch: typeof only) => setOnly((now) => Object.fromEntries(Object.entries({ ...now, ...patch }).filter(([, v]) => v)));
  const episodes = useQuery({ queryKey: ['member-timeline-cases', member.id], queryFn: () => listRecords('episode', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 50 }) });
  const [names, setNames] = useState<string[]>([]);
  const [more, setMore] = useState(false); const [typed, setTyped] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['member-timeline', member.id, objects.join(','), only],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ entries: Entry[]; more: boolean }>(`/api/members/${member.id}/timeline?${new URLSearchParams({ ...only, ...(pageParam ? { before: pageParam } : {}), ...(objects.length ? { objects: objects.join(',') } : {}) })}`),
    getNextPageParam: (last) => (last.more ? last.entries.filter((e) => e.object !== 'message').at(-1)?.at ?? null : null),
  });
  const tz = meta.agency.timezone;
  const time = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const entries = (query.data?.pages ?? []).flatMap((p) => p.entries);
  // The staff to choose from are those seen in the list; a choice stays while the list is narrowed to them.
  const seen = [...new Set([...names, ...entries.flatMap((e) => (e.userName ? [e.userName] : []))])].sort();
  if (seen.length !== names.length) setNames(seen);
  // By month, and in a month by day: the day stands once, what happened on it beside it, newest first.
  const months: Array<{ title: string; days: Array<{ day: string; entries: Entry[] }> }> = [];
  for (const e of entries) {
    const at = zoned(e.at); const title = at.format('MMMM YYYY'); const on = at.format('YYYY-MM-DD'); let m = months.at(-1); if (!m || m.title !== title) { m = { title, days: [] }; months.push(m); }
    let x = m.days.at(-1); if (!x || x.day !== on) { x = { day: on, entries: [] }; m.days.push(x); } x.entries.push(e);
  }
  const row = (e: Entry): RowItem => ({
    key: e.id, icon: ICON[e.object] ?? 'file', tone: 'none', title: e.object === 'member' || e.object === 'message' ? e.recordLabel || e.objectLabel : `${e.objectLabel}${e.recordLabel && e.recordLabel !== e.objectLabel ? `: ${e.recordLabel}` : ''}`, note: [e.summary, e.reason, [e.userName, e.source && e.source !== 'Message' ? e.source : null].filter(Boolean).join(', ')].filter(Boolean).join('. ').replace(/\.\. /g, '. '),
    end: time(e.at), to: e.object !== 'message' && e.object !== 'member' ? recordPath(e.object, e.recordId) : undefined,
  });
  const narrowed = Object.keys(only).length > 0 || objects.length > 0; const clear = () => { setKinds([]); setOnly({}); setTyped(''); };
  const extra = [only.episode, only.staff, only.from, only.to].filter(Boolean).length;
  return (
    <div className="mpp-stack">
      <div className="mpp-find">
        <Input.Search allowClear placeholder="Search the timeline" aria-label="Search the timeline" value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) set({ q: '' }); }} onSearch={(q) => set({ q: q.trim() })} />
        <Button type="text" icon={<Icon name="filter" />} aria-expanded={more} onClick={() => setMore(!more)}>Filter{extra ? ` (${extra})` : ''}</Button>
      </div>
      <Chips label="What the timeline shows" items={[{ key: 'all', label: 'Everything', on: !kinds.length, onPick: () => setKinds([]) }, ...FILTERS.map((f) => ({ key: f.value, label: f.label, on: kinds.includes(f.value), onPick: () => setKinds((now) => (now.includes(f.value) ? now.filter((k) => k !== f.value) : [...now, f.value])) }))]} />
      {more && <div className="mpp-filters">
        {(episodes.data?.records.length ?? 0) > 1 && <Select allowClear placeholder="Any case" aria-label="Program and case" value={only.episode} onChange={(episode) => set({ episode })} options={episodes.data!.records.map((r) => ({ value: r.id, label: [r._labels?.program_id, String(r.number)].filter(Boolean).join(', ') }))} />}
        <Select allowClear showSearch={searchBox(seen.length)} placeholder="Anyone" aria-label="Staff member" value={only.staff} onChange={(staff) => set({ staff })} options={seen.map((n) => ({ value: n, label: n }))} />
        <DateInput aria-label="From" placeholder="From" allowClear value={only.from} onChange={(from) => set({ from: from ?? '' })} />
        <DateInput aria-label="To" placeholder="To" allowClear value={only.to} onChange={(to) => set({ to: to ?? '' })} />
      </div>}
      {query.isPending ? <Skeleton active /> : query.error ? <Nothing title="The timeline could not be loaded." action={<Button onClick={() => void query.refetch()}>Try again</Button>} /> : entries.length === 0 ? <Nothing title={narrowed ? 'Nothing matches.' : 'Nothing happened on this record yet.'} action={narrowed ? <Button onClick={clear}>Clear filters</Button> : undefined} /> : months.map((m) => (
        <section key={m.title} className="mpp-part">
          <h3>{m.title}</h3>
          <ol className="mpp-days">{m.days.map((x) => <li key={x.day}><Leaf day={x.day} past /><div><span className="ss-sr-only">{formatDate(x.day)}</span><Rows label={formatDate(x.day)} items={x.entries.map(row)} /></div></li>)}</ol>
        </section>
      ))}
      <div className="mpp-foot">{query.hasNextPage && <Button onClick={() => void query.fetchNextPage()} loading={query.isFetchingNextPage}>Show earlier</Button>}{entries.length > 0 && <span className="l-quiet l-small">Times in {new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value}</span>}</div>
    </div>
  );
}

/** What happened last, in plain words and without the small changes between: started, finished, booked, written. The whole story with every change is under "See all". */
const TOLD = 'referral,episode,form_response,care_plan,calendar_event,note,outreach_attempt,authorization,document,consent,coverage,transition_event,referral_out';
const BEGAN: Record<string, string> = { referral: 'Referral received', episode: 'Case opened', note: 'Note written', care_plan: 'Care plan started', coverage: 'Coverage added', authorization: 'Authorization added', outreach_attempt: 'Contact logged' };
const AFTER: Record<string, string> = { form_response: ' started', calendar_event: ' booked', document: ' added', consent: ' recorded' };
function plain(e: Entry): string | null {
  const own = (e.recordLabel ?? '').replace(/^[A-Z]{1,4}-\d+\s*,?\s*/, '').trim(); const name = own || e.objectLabel;
  if (e.action === 'create') return BEGAN[e.object] ?? `${name}${AFTER[e.object] ?? ' added'}`;
  const moved = /(?:Status|Stage|Result): (?:.+? to )?([^,.]+)/.exec(e.summary ?? '')?.[1]?.trim(); if (!moved) return null;
  return `${e.object === 'episode' ? 'Case' : ['referral', 'note', 'care_plan', 'authorization', 'coverage'].includes(e.object) ? e.objectLabel : name}: ${moved.toLowerCase()}`;
}
export function LastEvents({ member }: { member: RecordRow }) {
  const q = useQuery({ queryKey: ['member-timeline', member.id, 'last'], queryFn: () => api<{ entries: Entry[] }>(`/api/members/${member.id}/timeline?objects=${TOLD}`) });
  if (q.isPending) return <Skeleton active paragraph={{ rows: 5 }} />; if (q.error) return <Nothing title="The history could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const seen = new Set<string>(); const told = q.data.entries.map((e) => ({ e, words: plain(e) })).filter((x) => { if (!x.words || seen.has(`${x.e.recordId}${x.words}`)) return false; seen.add(`${x.e.recordId}${x.words}`); return true; }).slice(0, 6);
  if (!told.length) return <p className="mb-none">Nothing happened yet.</p>;
  const months = told.reduce<Array<{ title: string; of: typeof told }>>((all, x) => { const title = zoned(x.e.at).format('MMMM YYYY'); const last = all.at(-1); if (last?.title === title) last.of.push(x); else all.push({ title, of: [x] }); return all; }, []);
  return <>{months.map((m) => <section key={m.title} className="mpp-part"><h3>{m.title}</h3><Rows label={m.title} items={m.of.map(({ e, words }) => ({ key: e.id, icon: ICON[e.object] ?? 'file', title: words, note: e.userName ?? undefined, end: zoned(e.at).format('MMM D'), to: recordPath(e.object, e.recordId) }))} /></section>)}</>;
}
