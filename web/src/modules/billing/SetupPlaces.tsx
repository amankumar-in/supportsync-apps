// Which payers and staff may be used at a site or in a county (CUST-014). A charge outside of it waits with the reason. A place that is not listed is not limited.
// Precedent: the facility setup of the leading practice systems, where providers and payers are ticked per facility.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { ListInput } from '../../platform/ListInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { useBillingRefresh } from './data';
import { count, errorText, LoadError, required } from './shared';
import { None, PanelForm, SetupPage } from './setupShared';

interface Named { id: string; name: string }
interface Limit { id: string; site_id: string | null; county: string | null; place: string; payers: Named[]; staff: Named[] }
interface LimitForm { by: 'site' | 'county'; site_id?: string | null; county?: string | null; payer_ids?: string[] | null; user_ids?: string[] | null }
const Names = ({ of, all }: { of: Named[]; all: string }) => (of.length ? <>{of.slice(0, 3).map((x) => x.name).join(', ')}{of.length > 3 && ` and ${of.length - 3} more`}</> : <None>{all}</None>);

export function SetupPlaces() {
  const { field, picklist } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [form, setForm] = useState<Limit | 'new' | null>(null);
  const q = useQuery({ queryKey: ['billing', 'place-limits'], queryFn: () => act<{ limits: Limit[]; can_change: boolean }>('list_place_limits', {}) }); const canEdit = q.data?.can_change === true; 
  // A place already listed is changed on its own line, so it is not offered a second time.
  const others = (q.data?.limits ?? []).filter((l) => form !== 'new' ? l.id !== form?.id : true);
  const sites = others.flatMap((l) => (l.site_id ? [l.site_id] : [])); const counties = (picklist(field('site', 'county')!.picklist)?.options ?? []).map((o) => o.value).filter((c) => !others.some((l) => l.county === c));
  const row = form === 'new' ? null : form;
  const told = (what: string, n: number) => { refresh(); message.success(n ? `${what}. ${count(n, 'charge')} checked again` : what); };
  const remove = (l: Limit) => modal.confirm({ title: `Remove the limits of ${l.place}?`, content: 'Every payer and all staff can be used there again. Charges on hold for this are checked again.', okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { const r = await act<{ checked: number }>('remove_place_limit', { limit_id: l.id }); setForm(null); told('Limits removed', r.checked); } catch (e) { message.error(errorText(e)); } } });
  return <SetupPage title="Sites, payers and staff" actions={canEdit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add restriction</Button>}>
    {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the sites" /> : <DataTable<Limit> rowKey="id" loading={q.isLoading} dataSource={q.data?.limits ?? []} opens={{ run: (l) => setForm(l), when: () => canEdit }} cards={['Payers', 'Staff']} pagination={{ pageSize: 50, hideOnSinglePage: true }}
      locale={{ emptyText: <Nothing sign="check" title="No sites with limits">All payers and staff can be used at every site.</Nothing> }}
      columns={[{ title: 'Site or county', key: 'p', render: (_, l) => <b>{l.place}</b> }, { title: 'Payers', key: 'y', render: (_, l) => <Names of={l.payers} all="All payers" /> }, { title: 'Staff', key: 's', render: (_, l) => <Names of={l.staff} all="All staff" /> }]} />}
    {form && <PanelForm<LimitForm> title={row ? row.place : 'Add restriction'} ok="Save" initial={row ? { by: row.site_id ? 'site' : 'county', site_id: row.site_id, county: row.county, payer_ids: row.payers.map((p) => p.id), user_ids: row.staff.map((p) => p.id) } : { by: 'site' }} onClose={() => setForm(null)}
      extra={row && <Button danger type="text" onClick={() => remove(row)}>Remove</Button>}
      onSave={async (v) => { const r = await act<{ checked: number }>('save_place_limit', { limit_id: row?.id ?? null, site_id: v.by === 'site' ? v.site_id : null, county: v.by === 'county' ? v.county : null, payer_ids: v.payer_ids ?? [], user_ids: v.user_ids ?? [] }); told('Saved', r.checked); }}>
      {(f) => <>
        <Form.Item name="by" label="Applies to"><Choose label="Applies to" options={[{ value: 'site', label: 'Site' }, { value: 'county', label: 'County' }]} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a: LimitForm, b: LimitForm) => a.by !== b.by}>{() => (f.getFieldValue('by') === 'county'
          ? <Form.Item name="county" label="County" rules={[required('County')]} extra="Counts for sites in this county without a line of their own, and for members of this county when a charge has no site."><PicklistInput among={counties} picklist={field('site', 'county')!.picklist!} /></Form.Item>
          : <Form.Item name="site_id" label="Site" rules={[required('Site')]}><LookupInput object="site" filters={sites.length ? [{ field: 'id', op: 'not_in', value: sites }] : undefined} /></Form.Item>)}</Form.Item>
        <Form.Item name="payer_ids" label="Payers"><ListInput listOf="payer" placeholder="All payers" /></Form.Item>
        <Form.Item name="user_ids" label="Staff"><ListInput listOf="user" placeholder="All staff" /></Form.Item>
      </>}
    </PanelForm>}
  </SetupPage>;
}
