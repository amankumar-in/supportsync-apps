// One listing of the directory: what the program does, for whom, what to bring, when and how to reach it, and who checked these facts when. Precedent: the program page of findhelp.
import { App, Button, Skeleton } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords, useSaveRecord } from '../../lib/records';
import { FieldValue } from '../../platform/FieldValue';
import { RecordHistory } from '../../platform/RecordPage';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Side } from '../../ui/Page';
import { fromRecord } from '../clinical/referrals/data';
import { ReferralTable } from '../clinical/referrals/ReferralViews';
import { errorText } from '../clinical/api';
import { CountyMap } from './CountyMap';
import { AddToListDialog, HoursWords, ReportDialog, ReviewDialog, ShareDialog, VerifyDialog, kindWords } from './Dialogs';
import { Favorite, ListingTags, ReferToListing } from './DirectoryPage';
import { milesWords, useListing, type Hours, type Suggestion } from './data';
import { ListingForm } from './ListingForm';

const BACK = { to: '/directory', label: 'Resource directory' }; type Ask = 'edit' | 'suggest' | 'report' | 'verify' | 'share' | 'refer' | 'list' | { review: Suggestion };
export function ListingPage() {
  const { id = '' } = useParams(); const [params] = useSearchParams(); const memberId = params.get('member'); const q = useListing(id, memberId); const member = useRecord('member', memberId ?? undefined).data; const { can, object, personName } = useMeta(); const { message, modal } = App.useApp(); const [ask, setAsk] = useState<Ask | null>(null); const close = () => setAsk(null); const save = useSaveRecord('resource');
  const referred = useRecords('referral_out', { filters: [{ field: 'resource_id', op: 'eq', value: id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 25 }, can('referral_out.view')); const back = memberId ? { to: `/directory?member=${memberId}`, label: BACK.label } : BACK;
  if (q.isLoading) return <Page cards parts className="is-setup"><Head title="Directory listing" back={back} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <Page cards parts className="is-setup"><Head title="Directory listing" back={back} /><Nothing title="This listing could not be opened" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>;
  const { listing: r, pending, needs, state } = q.data; const manage = can('resources.manage'); const closed = r.status === 'closed'; const f = (k: string) => object('resource')?.fields.find((x) => x.key === k); const has = (k: string) => r[k] !== null && r[k] !== undefined && r[k] !== '' && !(Array.isArray(r[k]) && !(r[k] as unknown[]).length); const show = (k: string) => (has(k) ? <FieldValue field={f(k)!} record={r} /> : null);
  const row = (label: string, k: string): [string, ReactNode] | null => (has(k) ? [label, show(k)] : null); const words = (title: string, k: string) => has(k) && <Section title={title}><p className="rd-text">{String(r[k])}</p></Section>;
  const who = member ? { id: member.id, name: String(member._name ?? '') } : null; const street = [r.street, r.unit].filter(Boolean).join(' '); const place = [r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '); const hidden = r.confidential_address === true; const lat = r.latitude === null || r.latitude === undefined ? null : Number(r.latitude);
  const status = (to: string, said: string) => save.mutateAsync({ id: r.id, values: { status: to } }).then(() => message.success(said), (e: unknown) => message.error(errorText(e)));
  const items = [
    ...(manage ? [{ key: 'e', label: 'Edit', onClick: () => setAsk('edit') }, ...(closed ? [] : [{ key: 'v', label: 'Verify', onClick: () => setAsk('verify') }]), { key: 'l', label: 'Add to list', onClick: () => setAsk('list') }] : []), ...(!manage && !closed ? [{ key: 's', label: 'Suggest a change', onClick: () => setAsk('suggest') }] : []), ...(closed ? [] : [{ key: 'r', label: 'Report a problem', onClick: () => setAsk('report') }]),
    ...(manage ? [closed ? { key: 'o', label: 'Reopen listing', onClick: () => void status('active', 'Listing reopened') } : { key: 'c', label: 'Close listing', danger: true, onClick: () => modal.confirm({ title: 'Close this listing?', content: 'It is no longer found in the directory. Earlier referrals keep it.', okText: 'Close listing', cancelText: 'Keep listing', onOk: () => status('closed', 'Listing closed') }) }] : []),
  ];
  return (
    <Page cards parts className="is-setup">
      <Head title={String(r.name)} back={back} status={!closed && <span className="bl-row"><ListingTags state={state} accepting={String(r.accepting)} /></span>} about={<span>{[needs.map((n) => n.name).join(', '), r._labels?.organization_id && <Link key="o" to={`/o/organization/${String(r.organization_id)}`}>{r._labels.organization_id}</Link>, q.data.miles !== null && `${milesWords(q.data.miles)} from ${q.data.near.zip}`].filter(Boolean).reduce<ReactNode[]>((all, x) => (all.length ? [...all, ' · ', x] : [x]), []).map((x, i) => <Fragment key={i}>{x}</Fragment>)}</span>}
        actions={<>{!closed && <Favorite id={r.id} on={q.data.favorite} />}<MoreActions items={items} />{!closed && can('resource_share.create') && <Button onClick={() => setAsk('share')}>Share</Button>}{!closed && can('referral_out.create') && <Button type="primary" onClick={() => setAsk('refer')}>New referral</Button>}</>} />
      <Notice of={[closed && { tone: 'warn', title: 'This program is closed' }, ...pending.map((s) => ({ tone: 'warn' as const, title: `${kindWords(s.kind)}, reported by ${s.suggested_name ?? 'staff'} on ${formatDate(s.created_at)}`, why: s.note ?? undefined, action: manage && <Button size="small" onClick={() => setAsk({ review: s })}>Review</Button> })),
        state === 'verify' && manage && { tone: 'warn', title: has('verified_on') ? `Last verified on ${formatDate(r.verified_on)}` : 'Nobody has verified this listing yet', action: <Button size="small" onClick={() => setAsk('verify')}>Verify</Button> }]} />
      <Columns side={<>
        <Side title="Contact details"><Facts items={[row('Phone', 'phone'), row('Email', 'email'), row('Website', 'website'), ['Hours', <HoursWords key="h" value={r.hours as Hours | null} />], row('Notes on hours', 'hours_note')]} /></Side>
        {(street || place || hidden || has('county') || has('service_area')) && <Side title="Location"><Facts items={[(street || place) && [hidden ? 'City' : 'Address', <>{street && <>{street}<br /></>}{place}</>], hidden && ['Confidential address', String(r.private_address ?? 'Call for the address')], row('County', 'county'), row('Area served', 'service_area')]} />{!hidden && lat !== null && <CountyMap small near={null} marks={[{ zip: String(r.zip ?? '').slice(0, 5), lat, lon: Number(r.longitude), ids: [r.id] }]} />}</Side>}
        <Side title="Listing"><Facts items={[['Last verified', has('verified_on') ? [formatDate(r.verified_on), r.verified_by ? r._labels?.verified_by ?? personName(String(r.verified_by)) : null, r.verified_how && String(r.verified_how).toLowerCase()].filter(Boolean).join(', ') : 'Never'], row('Source', 'source'), has('loaded_at') && ['Loaded', formatDate(r.loaded_at)], q.data.lists.length > 0 && ['Lists', q.data.lists.map((l, i) => <span key={l.id}>{i > 0 && ', '}<Link to={`/directory?list=${l.id}`}>{l.name}</Link></span>)], row('Staff notes', 'staff_notes')]} /></Side>
      </>}>
        {words('Services offered', 'description')}
        <Section title="Eligibility"><Facts items={[(r.accepting === 'yes' || r.accepting === 'unknown') && ['New clients', show('accepting')], row('Population served', 'groups'), row('Eligibility requirements', 'eligibility'), row('Languages', 'languages'), has('cost') && r.cost !== 'unknown' && ['Cost', <>{show('cost')}{has('cost_note') && `. ${String(r.cost_note)}`}</>]]} /></Section>
        {words('Documents to bring', 'documents_needed')}{words('How to apply', 'how_to_apply')}
        {(referred.data?.total ?? 0) > 0 && <Section title="Referrals to this program" count={referred.data!.total}><ReferralTable rows={referred.data!.records.map((x) => fromRecord(x))} empty="No referrals" /></Section>}
        <Folds><Fold title="Change history" summary="Who changed what, and when"><RecordHistory object="resource" id={id} /></Fold></Folds>
      </Columns>
      {(ask === 'edit' || ask === 'suggest') && <ListingForm listing={r} mode={ask === 'edit' ? 'manage' : 'suggest'} onClose={close} />}{ask === 'report' && <ReportDialog listing={{ id: r.id, name: String(r.name) }} onClose={close} />}{ask === 'verify' && <VerifyDialog listing={{ id: r.id, name: String(r.name) }} onClose={close} />}
      {ask === 'share' && <ShareDialog ids={[r.id]} member={who} onClose={close} />}{ask === 'list' && <AddToListDialog ids={[r.id]} onClose={close} />}{ask && typeof ask === 'object' && <ReviewDialog listing={r} suggestion={ask.review} onClose={close} />}
      {ask === 'refer' && <ReferToListing listing={{ id: r.id, name: String(r.name), organization_id: r.organization_id as string | null, organization: r._labels?.organization_id, services: needs.flatMap((n) => n.services ?? []) }} member={who} onClose={close} />}
    </Page>
  );
}
