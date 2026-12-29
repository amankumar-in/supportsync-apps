// The lists of the CRM (leads, partner organizations, their contacts, opportunities, campaigns) as pages of cards (registerListLook), like the list of members: the views people ask for as
// chips with counts, a search that is always open, and on a phone who it is, how it stands and what comes next (Attio's and Close's lead lists, looked at on Mobbin).
import { isValidElement, useMemo, type ReactNode } from 'react';
import { useSize } from '../../ui/size';
import { formatDate } from '../../lib/format';
import { isCompany, useMeta } from '../../lib/meta';
import type { Meta, RecordRow } from '../../lib/types';
import { registerListLook, type ListLook, type LookView } from '../registry';
import { useDealNext, useLeadNext } from './next-activity';
import '../../styles/member-list.css';

const noViews = (): LookView[] => [];
const noPicks = () => [];
const columnsOf = (object: string) => (meta: Meta) => meta.objects.find((o) => o.key === object)?.listColumns ?? [];
const noOwn = () => ({});
const useNextOf = (useNext: typeof useLeadNext) => (rows: RecordRow[]) => {
  const next = useNext(useMemo(() => rows.map((r) => r.id), [rows])); const phone = useSize() === 'phone';
  // On a phone a line with only a dash in it says nothing.
  return { next: (r: RecordRow) => { const v = next(r.id, r.name ? String(r.name) : undefined); return phone && isValidElement<{ className?: string }>(v) && v.props.className === 'ss-empty' ? null : v; } };
};
const NEXT: ListLook['own'] = [{ key: 'next', title: 'Next activity', wide: true }];

/** What a phone says under the name: how it stands at the right, then what is next or the one fact that tells them apart. */
function Under({ stands, line }: { stands?: ReactNode; line?: ReactNode }) {
  return <>{stands && <span className="lk-stage">{stands}</span>}{line && <span className="lk-step">{line}</span>}</>;
}
function Picked({ object, field, value }: { object: string; field: string; value: unknown }) {
  const { option, object: def } = useMeta(); const f = def(object)?.fields.find((x) => x.key === field);
  return <>{(f?.picklist && option(f.picklist, String(value ?? ''))?.label) || ''}</>;
}
const contact = (r: RecordRow) => (r.next_follow_up ? `Follow up ${formatDate(String(r.next_follow_up))}` : null);

registerListLook('lead', {
  names: (meta) => (isCompany(meta) ? { title: 'Agency leads', items: 'agency leads', add: 'Add agency lead' } : { title: 'People who may become members', items: 'member leads', add: 'Add member lead' }),
  search: 'Name, phone, email or number', useViews: noViews, usePicks: noPicks, columns: columnsOf('lead'), own: NEXT, useOwn: useNextOf(useLeadNext),
  chips: [{ view: 'open', label: 'Open leads', none: 'No open leads' }, { view: 'late', label: 'Response overdue', late: true, none: 'No response is overdue' }, { view: 'waiting', label: 'Not accepted', none: 'Every lead has an owner' }, { view: 'all', label: 'All leads' }],
  first: () => 'open',
  under: (r, own) => <Under stands={<Picked object="lead" field="status" value={r.status} />} line={own('next')} />,
});
registerListLook('organization', {
  search: 'Organization name or phone', useViews: noViews, usePicks: noPicks, columns: columnsOf('organization'), own: [], useOwn: noOwn,
  chips: [{ view: 'all', label: 'Current organizations' }, { view: 'partners', label: 'Referral partners', none: 'No referral partners yet' }, { view: 'visits', label: 'Visits overdue', late: true, none: 'No visit is overdue' }],
  under: (r) => <Under line={<><Picked object="organization" field="type" value={r.type} />{contact(r) ? ` · ${contact(r)}` : ''}</>} />,
});
registerListLook('contact', {
  search: 'Name, phone or email', useViews: noViews, usePicks: noPicks, columns: columnsOf('contact'), own: [], useOwn: noOwn,
  chips: [{ view: 'all', label: 'All contacts' }, { view: 'late', label: 'Follow-ups overdue', late: true, none: 'No follow-up is overdue' }],
  under: (r) => <Under line={[r.job_title, r._labels?.organization_id].filter(Boolean).join(' · ') || null} />,
});
registerListLook('opportunity', {
  names: (meta) => (isCompany(meta) ? { title: 'Agencies we’re selling to', items: 'open sales', add: 'Add agency lead', goes: '/o/lead?add=lead', board: true } : undefined),
  search: 'Opportunity name', useViews: noViews, usePicks: noPicks, columns: columnsOf('opportunity'), own: NEXT, useOwn: useNextOf(useDealNext),
  chips: [{ view: 'open', label: 'In progress', none: 'No open opportunities' }, { view: 'overdue', label: 'Past close date', late: true, none: 'Nothing is past its close date' }, { view: 'closing', label: 'Closing this month', none: 'Nothing closes this month' }, { view: 'all', label: 'All opportunities' }],
  first: () => 'open',
  under: (r, own) => <><Under line={own('next')} /><Under line={<Picked object="opportunity" field="stage" value={r.stage} />} /></>,
});
registerListLook('campaign', {
  search: 'Campaign name', useViews: noViews, usePicks: noPicks, columns: columnsOf('campaign'), own: [], useOwn: noOwn,
  chips: [{ view: 'all', label: 'All campaigns', none: 'No campaigns yet' }, { view: 'mine', label: 'Mine', none: 'No campaign of yours' }],
  under: (r) => <Under stands={<Picked object="campaign" field="status" value={r.status} />} line={r.type ? <Picked object="campaign" field="type" value={r.type} /> : 'Type not set'} />,
});
