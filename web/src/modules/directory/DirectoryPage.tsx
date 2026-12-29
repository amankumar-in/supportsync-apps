// The resource directory: community programs found by need, words and distance, as a list beside a map; the lists the agency keeps; what waits for a person who manages it.
// Precedents: findhelp (need and ZIP code first, filters after), Google Maps (list and map move together).
import { Button, Checkbox, Drawer, Form, Input, Pagination, Popover, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { count, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords, useDeleteRecord, useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { NewButton, ViewHead } from '../../ui/ListBar';
import { Count, MoreActions, Nothing, Notice, Page, Section, Status, Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { NewReferralDrawer, useNeeds } from '../clinical/referrals/NewReferral';
import { LoadError } from '../clinical/shared';
import { StartImport } from '../imports/StartImport';
import { CountyMap } from './CountyMap';
import { AddToListDialog, ListDialog, ReviewDialog, ShareDialog, VerifyDialog, kindWords } from './Dialogs';
import { milesWords, useSearch, useWork, zipRule, type Found, type Search, type Suggestion } from './data';
import { ListingForm } from './ListingForm';

export const ListingTags = ({ state, accepting }: { state: Found['state']; accepting: string }) => <>{accepting === 'no' && <Status tone="bad">Not accepting new clients</Status>}{accepting === 'waitlist' && <Status tone="warn">Waiting list</Status>}{state === 'flagged' && <Status tone="warn">Flagged</Status>}{state === 'verify' && <Status tone="warn">Needs re-verification</Status>}</>;
export function Favorite({ id, on }: { id: string; on: boolean }) { const [now, setNow] = useState(on); useEffect(() => setNow(on), [on]); return <Button type="text" icon={<Icon name="star" on={now} />} aria-pressed={now} aria-label={now ? 'Remove from favorites' : 'Add to favorites'} onClick={() => { setNow(!now); act('set_resource_favorite', { resource_id: id, favorite: !now }).catch(() => setNow(now)); }} />; }

type Tab = 'find' | 'lists' | 'review'; const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);
export function DirectoryPage() {
  const { can } = useMeta(); const phone = useSize() === 'phone'; const [params, setParams] = useSearchParams(); const manage = can('resources.manage'); const work = useWork().data; const [ask, setAsk] = useState<'new' | 'import' | 'list' | null>(null); const navigate = useNavigate();
  const tab: Tab = params.get('tab') === 'lists' ? 'lists' : params.get('tab') === 'review' && manage ? 'review' : 'find'; const waiting = (work?.suggestions ?? 0) + (work?.verify ?? 0);
  const items = [...(manage && can('data.import') && can('resource.import') ? [{ key: 'i', icon: <Icon name="upload" />, label: 'Import', onClick: () => setAsk('import') }] : []), ...(manage ? [{ key: 'n', icon: <Icon name="settings" />, label: 'Need categories', onClick: () => navigate('/admin/referrals') }] : [])];
  return (
    <Page cards className={phone ? 'ss-list ls-led' : undefined}>
      <ViewHead title="Resource directory" value={tab} onChange={(k) => setParams((p) => { const n = new URLSearchParams(p); if (k === 'find') n.delete('tab'); else n.set('tab', k); return n; }, { replace: true })}
        views={[{ key: 'find', name: 'Find', title: 'Find programs' }, { key: 'lists', name: 'Lists', title: 'Program lists' }, ...(manage ? [{ key: 'review', name: 'To review', count: waiting || undefined }] : [])]}
        actions={<>{items.length > 0 && <MoreActions items={items} />}{manage && (tab === 'lists' ? <NewButton words="New list" onClick={() => setAsk('list')} /> : <NewButton words="New listing" onClick={() => setAsk('new')} />)}</>} />
      {tab === 'find' ? <Find /> : tab === 'lists' ? <Lists manage={manage} /> : <Review />}
      {ask === 'new' && <ListingForm mode="manage" onClose={() => setAsk(null)} onSaved={(id) => navigate(`/directory/${id}`)} />}{ask === 'import' && <StartImport object="resource" onClose={() => setAsk(null)} />}{ask === 'list' && <ListDialog onClose={() => setAsk(null)} />}
    </Page>
  );
}

function Find() {
  const { can } = useMeta(); const phone = useSize() === 'phone'; const [params, setParams] = useSearchParams(); const get = (k: string) => params.get(k); const set = (v: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); if (!('page' in v)) n.delete('page'); for (const [k, x] of Object.entries(v)) if (x) n.set(k, x); else n.delete(k); return n; }, { replace: true });
  // The words typed and the ZIP code stay out of the address: together with a member they would say what somebody looks for.
  const [q, setQ] = useState(''); const [words, setWords] = useState(''); useEffect(() => { const t = window.setTimeout(() => setWords(q.trim()), 300); return () => window.clearTimeout(t); }, [q]); const [zip, setZip] = useState(''); const goodZip = zipRule.pattern.test(zip) ? zip : null;
  const memberId = get('member'); const member = useRecord('member', memberId ?? undefined).data; const listId = get('list'); const shown = useRecord('resource_list', listId ?? undefined).data; const needs = useNeeds(can('need_category.view')).data ?? []; const [picked, setPicked] = useState<Found[]>([]); const [active, setActive] = useState<string | null>(null); const [ask, setAsk] = useState<'share' | 'refer' | 'list' | null>(null); const [view, setView] = useState<'list' | 'map'>('list'); const [refer, setRefer] = useState<Found | null>(null); const [filtering, setFiltering] = useState(false);
  const chosen = list(get('needs')); const search: Search = { q: words, needs: chosen, zip: goodZip, in_zip: get('at'), member_id: memberId, miles: get('miles') ? Number(get('miles')) : null, languages: list(get('languages')), groups: list(get('groups')), cost: list(get('cost')), open: get('open') as Search['open'], accepting: get('accepting') === '1', favorites: get('favorites') === '1', state: get('state') as Search['state'], list_id: listId, page: Number(get('page') ?? 1) };
  const found = useSearch(search); const r = found.data; const filters = [...(phone ? ['needs', 'miles', 'member'] : []), 'languages', 'groups', 'cost', 'open', 'accepting', 'favorites', 'state'].filter((k) => get(k)).length; const near = r?.near;
  // The marks stay while one of them is chosen, so that another can be chosen beside it.
  const wide = useSearch({ ...search, in_zip: null, page: 1 }, Boolean(get('at'))); const marks = (get('at') ? wide.data : r)?.marks ?? []; const pick = (x: Found, on: boolean) => setPicked((p) => (on ? [...p, x] : p.filter((y) => y.id !== x.id)));
  const who = member ? { id: member.id, name: String(member._name ?? '') } : null; const one = picked.length === 1 ? picked[0]! : null; const canRefer = can('referral_out.create');
  const more = (
    <div className="rd-filters">
      <Form layout="vertical" component="div">
        <Form.Item label="Opening hours" required><Choose value={get('open') ?? ''} onChange={(v) => set({ open: String(v) || null })} options={[{ value: '', label: 'Any' }, { value: 'now', label: 'Open now' }, { value: 'evenings', label: 'Evenings' }, { value: 'weekends', label: 'Weekends' }]} /></Form.Item>
        <Form.Item label="Languages" required><PicklistInput picklist="language" multiple value={search.languages} onChange={(v) => set({ languages: (v as string[] | null)?.join(',') || null })} /></Form.Item>
        <Form.Item label="Population served" required><PicklistInput picklist="resource_group" multiple value={search.groups} onChange={(v) => set({ groups: (v as string[] | null)?.join(',') || null })} /></Form.Item>
        <Form.Item label="Cost" required><PicklistInput picklist="resource_cost" multiple value={search.cost} onChange={(v) => set({ cost: (v as string[] | null)?.join(',') || null })} /></Form.Item>
        <div className="rd-ticks"><Checkbox checked={search.accepting} onChange={(e) => set({ accepting: e.target.checked ? '1' : null })}>Accepting new clients</Checkbox><Checkbox checked={search.favorites} onChange={(e) => set({ favorites: e.target.checked ? '1' : null })}>My favorites</Checkbox><Checkbox checked={get('state') === 'flagged'} onChange={(e) => set({ state: e.target.checked ? 'flagged' : null })}>Flagged</Checkbox><Checkbox checked={get('state') === 'verify'} onChange={(e) => set({ state: e.target.checked ? 'verify' : null })}>Needs re-verification</Checkbox></div>
      </Form>
      {filters > 0 && <Button onClick={() => set({ languages: null, groups: null, cost: null, open: null, accepting: null, favorites: null, state: null })}>Clear filters</Button>}
    </div>);
  // On a phone the row holds the search and one word; what narrows the list (needs, place, member) stands with the other filters in the sheet. Precedent: the search rows of Airbnb and Yelp.
  const narrow = <><Select className="rd-needs" mode="multiple" maxTagCount="responsive" allowClear placeholder="Needs" aria-label="Needs" showSearch={searchBox(needs.length)} value={chosen} onChange={(v: string[]) => set({ needs: v.join(',') || null })} options={needs.map((n) => ({ value: n.id, label: String(n.name) }))} /><Input className="rd-zip" allowClear inputMode="numeric" maxLength={5} prefix={<Icon name="place" size={16} />} placeholder={near?.from === 'member' ? near.zip ?? 'ZIP code' : 'ZIP code'} aria-label="ZIP code" value={zip} status={zip && !goodZip && zip.length === 5 ? 'error' : undefined} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} />{near?.place && <Select className="rd-miles" allowClear placeholder="Any distance" aria-label="Distance" value={search.miles ?? undefined} onChange={(v?: number) => set({ miles: v ? String(v) : null })} options={[2, 5, 10, 25, 50, 100].map((n) => ({ value: n, label: `Within ${n} miles` }))} />}{can('member.view') && <div className="rd-member"><LookupInput object="member" placeholder="For a member" value={memberId ?? undefined} initialLabel={who?.name} onChange={(v) => set({ member: (v as string | null) ?? null })} /></div>}</>;
  return (
    <>
      <Panel>
      <div className="ss-list-toolbar rd-toolbar">
        <Input className="rd-search" allowClear prefix={<Icon name="search" size={16} />} placeholder="Search programs" aria-label="Search programs" value={q} onChange={(e) => { setQ(e.target.value); if (get('page')) set({}); }} />
        {!phone && narrow}
        {phone ? <Button icon={<Icon name="filter" />} onClick={() => setFiltering(true)}>Filters{filters > 0 && <Count n={filters} />}</Button> : <Popover trigger="click" placement="bottomRight" content={more}><Button icon={<Icon name="filter" />}>Filters{filters > 0 && <Count n={filters} />}</Button></Popover>}
        {phone && <Drawer open={filtering} placement="bottom" size="large" title="Filters" onClose={() => setFiltering(false)} footer={<div className="bl-dialog-foot"><Button type="primary" onClick={() => setFiltering(false)}>{r ? `Show ${count(r.total, 'program')}` : 'Show programs'}</Button></div>}><div className="l-grid l-g12 ss-gap-bottom">{narrow}</div>{more}</Drawer>}
      </div>
      {(listId || get('at')) && <div className="rd-chips">{listId && <Button size="small" onClick={() => set({ list: null })}>List: {String(shown?.name ?? '')} <Icon name="close" size={12} /></Button>}{get('at') && <Button size="small" onClick={() => set({ at: null })}>ZIP code {get('at')} <Icon name="close" size={12} /></Button>}</div>}
      <Notice of={[near?.ask && !zip && { tone: 'warn', title: near.ask, why: 'Enter a ZIP code to see distances.' }]} />
      {found.error ? <LoadError error={found.error} onRetry={() => void found.refetch()} /> : !r ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <div className={`rd-find is-${view}`}>
          <div className="rd-list">
            <div className="rd-list-head"><span role="status">{count(r.total, 'program')}{near?.place && `, nearest to ${near.zip} first`}</span>{phone && <Choose view label="View" value={view} onChange={(v) => setView(v)} options={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />}</div>
            {picked.length > 0 && <div className="rd-picked"><b>{picked.length} selected</b><span className="bl-row">{can('resource_share.create') && <Button size="small" icon={<Icon name="send" />} onClick={() => setAsk('share')}>Share</Button>}{one && canRefer && <Button size="small" onClick={() => { setRefer(one); setAsk('refer'); }}>New referral</Button>}{can('resources.manage') && <Button size="small" onClick={() => setAsk('list')}>Add to list</Button>}<Button size="small" type="text" onClick={() => setPicked([])}>Clear</Button></span></div>}
            {r.listings.length ? <ul className="rd-rows">{r.listings.map((x) => (
              <li key={x.id} onMouseEnter={() => setActive(x.id)} onMouseLeave={() => setActive(null)}>
                <Checkbox aria-label={`Select ${x.name}`} checked={picked.some((y) => y.id === x.id)} disabled={picked.length >= 10 && !picked.some((y) => y.id === x.id)} onChange={(e) => pick(x, e.target.checked)} />
                <div className="rd-row">
                  <div className="rd-name"><Link to={`/directory/${x.id}${memberId ? `?member=${memberId}` : ''}`}>{x.name}</Link><ListingTags state={x.state} accepting={x.accepting} /></div>
                  <p>{x.description}</p>
                  <small>{[x.miles !== null && milesWords(x.miles), x.city ?? x.service_area, x.open_now === true ? 'Open now' : x.open_now === false ? 'Closed now' : null, x.phone && formatPhone(x.phone)].filter(Boolean).join(' · ')}</small>
                </div>
                <Favorite id={x.id} on={x.favorite} />
              </li>))}</ul> : <Nothing title="No programs found" action={(filters > 0 || chosen.length > 0 || search.miles || get('at')) && <Button onClick={() => set({ languages: null, groups: null, cost: null, open: null, accepting: null, favorites: null, state: null, needs: null, miles: null, at: null })}>Clear filters</Button>} />}
            {r.total > r.pageSize && <Pagination size="small" current={r.page} pageSize={r.pageSize} total={r.total} showSizeChanger={false} onChange={(n) => set({ page: String(n) })} />}
          </div>
          <div className="rd-map-side"><CountyMap marks={marks} place={(ids) => r?.listings.find((x) => ids.includes(x.id))?.city ?? null} near={near ?? null} active={active} chosen={get('at')} onPick={(z) => set({ at: z })} /></div>
        </div>)}
      </Panel>
      {ask === 'share' && <ShareDialog ids={picked.map((x) => x.id)} member={who} onClose={() => setAsk(null)} onDone={() => setPicked([])} />}{ask === 'list' && <AddToListDialog ids={picked.map((x) => x.id)} onClose={() => setAsk(null)} onDone={() => setPicked([])} />}
      {ask === 'refer' && refer && <ReferToListing listing={refer} member={who} onClose={() => setAsk(null)} />}
    </>
  );
}
/** A referral that starts from a listing keeps the link to it. The contact details of a listing are no route for sending. */
export function ReferToListing({ listing, member, episodeId, onClose }: { listing: { id: string; name: string; organization_id?: string | null; organization?: string | null; services?: string[] }; member?: { id: string; name: string } | null; episodeId?: string | null; onClose: () => void }) {
  return <NewReferralDrawer open member={member} from={{ resourceId: listing.id, episodeId, organizationId: listing.organization_id, organizationName: listing.organization ?? listing.name, service: listing.services?.length === 1 ? listing.services[0] : null }} onClose={onClose} />;
}

function Lists({ manage }: { manage: boolean }) {
  const [, setParams] = useSearchParams(); const q = useQuery({ queryKey: ['records', 'resource_list', 'all'], queryFn: () => listRecords('resource_list', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }) }); const [edit, setEdit] = useState<RecordRow | null>(null); const remove = useDeleteRecord('resource_list');
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <>
      <DataTable<RecordRow> rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} pagination={false} cards={['description', 'items']} locale={{ emptyText: 'No resource lists' }} opens={{ run: (l) => setParams({ list: l.id }) }} columns={[
        { title: 'Name', key: 'name', render: (_, l) => <b>{String(l.name)}</b> }, { title: 'Description', key: 'description', render: (_, l) => String(l.description ?? '') }, { title: 'Listings', key: 'items', align: 'right', render: (_, l) => ((l.items as string[] | null) ?? []).length },
        ...(manage ? [{ title: 'Status', key: 'published', render: (_: unknown, l: RecordRow) => (l.published ? <Status tone="good">Published</Status> : <Status tone="none">Draft</Status>) }, { title: '', key: 'do', width: 56, render: (_: unknown, l: RecordRow) => <MoreActions label={`Actions for ${String(l.name)}`} items={[{ key: 'e', label: 'Edit', onClick: () => setEdit(l) }, { key: 'd', label: 'Delete', danger: true, onClick: () => remove.mutate(l.id) }]} /> }] : []),
      ]} />
      {edit && <ListDialog list={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

type Waiting = RecordRow & { resource_id: string; kind: Suggestion['kind'] };
function Review() {
  const q = useQuery({ queryKey: ['records', 'resource_suggestion', 'pending'], queryFn: () => listRecords('resource_suggestion', { filters: [{ field: 'status', op: 'eq', value: 'pending' }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 200 }) }); const [page, setPage] = useState(1); const again = useSearch({ state: 'verify', page }); const [open, setOpen] = useState<Waiting | null>(null); const [verify, setVerify] = useState<Found | null>(null);
  const listing = useQuery({ queryKey: ['record', 'resource', open?.resource_id], enabled: Boolean(open), queryFn: () => api<RecordRow>(`/api/o/resource/${open!.resource_id}`) }).data;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />; const rows = (q.data?.records ?? []) as Waiting[];
  return (
    <>
      <Section title="Suggestions" count={rows.length}>
        <DataTable<Waiting> rowKey="id" loading={q.isLoading} dataSource={rows} pagination={false} cards={['kind', 'by']} locale={{ emptyText: 'No suggestions' }} opens={{ run: setOpen }} columns={[
          { title: 'Program', key: 'name', render: (_, s) => <b>{s._labels?.resource_id}</b> }, { title: 'Suggestion', key: 'kind', render: (_, s) => kindWords(s.kind) }, { title: 'Comments', key: 'note', render: (_, s) => String(s.note ?? '') }, { title: 'Suggested by', key: 'by', render: (_, s) => `${s._labels?.suggested_by ?? ''}, ${formatDate(s.created_at)}` },
        ]} />
      </Section>
      <Section title="Needs re-verification" count={again.data?.total ?? 0} extra={again.data?.to_verify_after == null && <Link to="/admin/referrals?tab=settings">Set the number of days</Link>}>
        <DataTable<Found> rowKey="id" loading={again.isLoading} dataSource={again.data?.listings ?? []} pagination={(again.data?.total ?? 0) > 25 ? { current: page, pageSize: 25, total: again.data!.total, showSizeChanger: false, onChange: setPage } : false} cards={['phone', 'verified']} locale={{ emptyText: 'No listings to verify' }} opens={{ to: (x) => `/directory/${x.id}` }} columns={[
          { title: 'Program', key: 'name', render: (_, x) => <b>{x.name}</b> }, { title: 'Phone', key: 'phone', render: (_, x) => formatPhone(x.phone) }, { title: 'Last verified', key: 'verified', render: (_, x) => (x.verified_on ? formatDate(x.verified_on) : 'Never') }, { title: '', key: 'do', align: 'right', render: (_, x) => <Button size="small" onClick={() => setVerify(x)}>Verify</Button> },
        ]} />
      </Section>
      {open && listing && <ReviewDialog listing={listing} suggestion={{ id: open.id, kind: open.kind, changes: open.changes as Record<string, unknown> | null, note: open.note as string | null, suggested_by: null, suggested_name: open._labels?.suggested_by ?? null, created_at: String(open.created_at) }} onClose={() => setOpen(null)} />}
      {verify && <VerifyDialog listing={verify} onClose={() => setVerify(null)} />}
    </>
  );
}
