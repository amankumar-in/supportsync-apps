// One role: its name, how far it sees, and what it may do in each area, record type by record type.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Select, Skeleton } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { GROUPS } from '../../shell/nav';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Fold, Folds, Head, MoreActions, Nothing, Page, Section, Side, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';
import { need } from '../programs/FormPanel';
import { type Role, useAllRoles } from './RolesSetup';

interface Item { key: string; label: string; group: string }
export interface Catalog { actions: string[]; objects: Item[]; special: Item[]; recordAccess: Array<{ key: Role['record_access']; label: string; description: string }> }
export const useCatalog = () => useQuery({ queryKey: ['permission-catalog'], queryFn: () => api<Catalog>('/api/permissions/catalog'), staleTime: Infinity });
export const FUNCTION: Record<string, string> = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', import: 'Import', export: 'Export', print: 'Print', approve: 'Approve' };
const LEVELS = [{ value: 'none', label: 'No access' }, { value: 'view', label: 'View' }, { value: 'work', label: 'View, create and edit' }, { value: 'full', label: 'Everything' }];
const OF_LEVEL: Record<string, string[] | null> = { none: [], view: ['view'], work: ['view', 'create', 'edit'], full: null };
interface Draft { name: string; description: string; permissions: Set<string>; reach: Role['record_access'] }
const said = (e: unknown, otherwise: string) => (e instanceof Error ? e.message : otherwise);

export function RolePage() {
  const { id } = useParams(); const [params] = useSearchParams(); const roles = useAllRoles(); const catalog = useCatalog(); const from = roles.data?.roles.find((r) => r.id === params.get('from')) ?? null; const role = roles.data?.roles.find((r) => r.id === id) ?? null;
  if (roles.isLoading || catalog.isLoading) return <Page cards parts><Skeleton active /></Page>;
  if (roles.error || catalog.error || !roles.data || !catalog.data) return <Page cards parts><Nothing title="The role could not be loaded" action={<Button onClick={() => { void roles.refetch(); void catalog.refetch(); }}>Try again</Button>} /></Page>;
  if (id && !role) return <Page cards parts><Head title="Role" back={{ to: '/setup/roles', label: 'Roles and permissions' }} /><Nothing title="This role no longer exists" /></Page>;
  return <Editor key={role ? `${role.id}:${role.name}:${role.permissions.length}:${role.retired}` : `new:${from?.id ?? ''}`} role={role} from={from} newLocks={roles.data.new_locks} catalog={catalog.data} roles={roles.data.roles} />;
}

function Editor({ role, from, newLocks, catalog, roles }: { role: Role | null; from: Role | null; newLocks: Record<string, string>; catalog: Catalog; roles: Role[] }) {
  const { refresh, meta } = useMeta(); /* Record types of an area the agency turned off are not listed: their permissions stay as they are and come back with the area. */ const off = meta.off ?? []; const { message, modal } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [moving, setMoving] = useState(false); const [search, setSearch] = useState('');
  // A new role has the limits of every role an agency makes, and those of the role it is copied from.
  const locks = useMemo(() => (role ? role.locks ?? {} : { ...newLocks, ...from?.locks }), [role, from, newLocks]); const why = [...new Set(Object.values(locks))];
  const start = useMemo<Draft>(() => { const r = role ?? from; return { name: role ? role.name : from ? `Copy of ${from.name}` : '', description: r?.description ?? '', permissions: new Set((r?.permissions ?? []).filter((p) => role || !locks[p])), reach: r?.record_access ?? 'own' }; }, [role, from, locks]);
  const [draft, setDraft] = useState<Draft>(start); const closed = Boolean(role?.retired); const has = (p: string) => draft.permissions.has(p);
  const dirty = draft.name !== start.name || draft.description !== start.description || draft.reach !== start.reach || draft.permissions.size !== start.permissions.size || [...start.permissions].some((p) => !draft.permissions.has(p));
  useEffect(() => { if (!dirty) return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stay); return () => window.removeEventListener('beforeunload', stay); }, [dirty]);
  const change = (next: (permissions: Set<string>) => void) => setDraft((d) => { const permissions = new Set(d.permissions); next(permissions); return { ...d, permissions }; });
  // Whoever creates, prints or approves a record also sees it, and who does not see it does nothing with it.
  const turn = (object: string, action: string, on: boolean) => change((p) => {
    if (on) { if (!locks[`${object}.${action}`]) { p.add(`${object}.${action}`); p.add(`${object}.view`); } } else for (const a of action === 'view' ? catalog.actions : [action]) p.delete(`${object}.${a}`);
  });
  const setArea = (objects: Item[], level: string) => change((p) => { const actions = OF_LEVEL[level] ?? catalog.actions; for (const o of objects) for (const a of catalog.actions) { const key = `${o.key}.${a}`; if (actions.includes(a) && !locks[key]) p.add(key); else p.delete(key); } });

  const save = async () => {
    if (draft.name.trim().length < 2) { message.error('Name is required.'); return; } setBusy(true);
    try {
      const json = { name: draft.name.trim(), description: draft.description.trim(), permissions: [...draft.permissions], recordAccess: draft.reach, ...(role ? {} : { basedOn: from?.key ?? null }) };
      const made = await api<{ id?: string }>(role ? `/api/setup/roles/${role.id}` : '/api/setup/roles', { method: role ? 'PATCH' : 'POST', json }); await client.invalidateQueries({ queryKey: ['setup-roles'] }); await refresh(); message.success(role ? 'Role saved' : 'Role created'); if (made.id && !role) navigate(`/setup/roles/${made.id}`, { replace: true });
    } catch (e) { message.error(said(e, 'The role could not be saved. Try again.'), 8); } finally { setBusy(false); }
  };
  const leave = () => { if (dirty) modal.confirm({ title: 'Discard changes?', content: 'What you changed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: () => navigate('/setup/roles') }); else navigate('/setup/roles'); };
  const remove = () => { if (!role) return; if (role.people) { setMoving(true); return; } modal.confirm({ title: role.assigned ? `Retire “${role.name}”?` : `Delete “${role.name}”?`, content: role.assigned ? 'Nobody can be given it anymore. Its name stays in the audit log, and you can restore it.' : undefined, okText: role.assigned ? 'Retire role' : 'Delete role', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/setup/roles/${role.id}`, { method: 'DELETE' }); await client.invalidateQueries({ queryKey: ['setup-roles'] }); await refresh(); message.success(role.assigned ? 'Role retired' : 'Role deleted'); navigate('/setup/roles'); } catch (e) { message.error(said(e, 'The role could not be deleted. Try again.'), 8); } } }); };
  const restore = async () => { try { await api(`/api/setup/roles/${role!.id}/restore`, { json: {} }); await client.invalidateQueries({ queryKey: ['setup-roles'] }); await refresh(); message.success('Role restored'); } catch (e) { message.error(said(e, 'The role could not be restored. Try again.'), 8); } };

  const term = search.trim().toLowerCase(); const areas = [...GROUPS.map((g) => ({ key: g.key as string, label: g.label as string })), ...[...new Set(catalog.objects.map((o) => o.group))].filter((k) => !GROUPS.some((g) => g.key === k)).map((k) => ({ key: k, label: 'Other' }))].map((g) => ({ ...g, all: catalog.objects.filter((o) => o.group === g.key && !off.includes(o.key)) })).filter((g) => g.all.length);
  const found = areas.map((g) => ({ ...g, objects: g.all.filter((o) => !term || o.label.toLowerCase().includes(term)) })).filter((g) => g.objects.length); const kinds = [...new Set(catalog.special.map((s) => s.group))].map((name) => ({ name, items: catalog.special.filter((s) => s.group === name && (!term || s.label.toLowerCase().includes(term))) })).filter((g) => g.items.length);
  const levelOf = (objects: Item[]) => LEVELS.find((l) => { const want = OF_LEVEL[l.value] ?? catalog.actions; return objects.every((o) => catalog.actions.every((a) => has(`${o.key}.${a}`) === (want.includes(a) && !locks[`${o.key}.${a}`]))); })?.value;
  const grid = (objects: Item[]) => <DataTable<Item> opens={null} size="small" className="ss-perm-grid" pagination={false} rowKey="key" dataSource={objects} cards={catalog.actions} columns={[
    { title: 'Record type', key: 'label', render: (_, o) => <b>{o.label}</b> },
    ...catalog.actions.map((a) => ({ title: FUNCTION[a] ?? a, key: a, width: 84, align: 'center' as const, render: (_: unknown, o: Item) => <Checkbox aria-label={`${FUNCTION[a] ?? a}: ${o.label}`} checked={has(`${o.key}.${a}`)} disabled={closed || (Boolean(locks[`${o.key}.${a}`]) && !has(`${o.key}.${a}`))} onChange={(e) => turn(o.key, a, e.target.checked)} /> })),
  ]} />;
  return (
    <Page cards parts>
      <Head title={role ? role.name : 'New role'} status={role?.retired ? <Status tone="none">Retired</Status> : undefined} back={{ label: 'Roles and permissions', onBack: leave }} actions={<>
        {role && <MoreActions items={[...(closed ? [] : [{ key: 'copy', label: 'Copy', onClick: () => navigate(`/setup/roles/new?from=${role.id}`) }]), { key: 'history', label: 'History', onClick: () => navigate(`/setup/history?kind=role&item=${role.id}`) }, ...(!role.system && !closed ? [{ type: 'divider' as const }, { key: 'delete', label: role.assigned ? 'Retire' : 'Delete', danger: true, onClick: remove }] : [])]} />}
        {closed ? <Button type="primary" onClick={() => void restore()}>Restore</Button> : (dirty || !role) && <Button type="primary" loading={busy} onClick={() => void save()}>{role ? 'Save' : 'Create role'}</Button>}
      </>} />
      <Columns side={<>
        {role && <People role={role} onMove={() => setMoving(true)} />}
        {why.length > 0 && <Side title="Not available to this role">{why.length === 1 ? <p className="l-quiet">{why[0]}</p> : <ul className="rl-why">{why.map((w) => <li key={w}>{w}</li>)}</ul>}</Side>}
      </>}>
        <Section title="Role"><Form layout="vertical" component="div" disabled={closed}>
          <Form.Item label="Name" required><Input value={draft.name} maxLength={80} aria-label="Name" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Form.Item>
          <Form.Item label="Description"><Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} value={draft.description} maxLength={400} aria-label="Description" onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Form.Item>
          <Form.Item label="Record access"><Choose label="Record access" disabled={closed} value={draft.reach} onChange={(reach) => setDraft({ ...draft, reach })} options={catalog.recordAccess.map((r) => ({ value: r.key, label: r.label, note: r.description }))} /></Form.Item>
        </Form></Section>
        <Section title="Record types" className="rl-gap">
          <div className="ss-list-toolbar"><Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search" aria-label="Search record types and permissions" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          {found.length === 0 && <Nothing title="No record types found" />}
          <Folds>{found.map((g) => { const open = g.all.filter((o) => has(`${o.key}.view`)).length; return <Fold key={`${g.key}:${term ? 'found' : ''}`} open={Boolean(term)} title={g.label} summary={open ? `${open} of ${count(g.all.length, 'record type')}` : 'No access'}>
            {!term && !closed && <Form layout="vertical" component="div"><Form.Item label="Whole area"><Select className="rl-level" aria-label={`Whole area: ${g.label}`} placeholder="Differs by record type" value={levelOf(g.all)} options={LEVELS} showSearch={false} onChange={(level: string) => setArea(g.all, level)} /></Form.Item></Form>}
            {grid(g.objects)}
          </Fold>; })}</Folds>
        </Section>
        <Section title="Other rights" className="rl-gap">
          {kinds.length === 0 && <Nothing title="No rights found" />}
          <Folds>{kinds.map((g) => { const on = catalog.special.filter((s) => s.group === g.name && has(s.key)).length; return <Fold key={`${g.name}:${term ? 'found' : ''}`} open={Boolean(term)} title={g.name} summary={on ? `${on} of ${catalog.special.filter((s) => s.group === g.name).length}` : 'None'}>
            <div className="rl-checks">{g.items.map((s) => <Checkbox key={s.key} checked={has(s.key)} disabled={closed || (Boolean(locks[s.key]) && !has(s.key))} onChange={(e) => change((p) => { if (e.target.checked) p.add(s.key); else p.delete(s.key); })}>{s.label}</Checkbox>)}</div>
          </Fold>; })}</Folds>
        </Section>
      </Columns>
      {moving && role && <Move role={role} roles={roles} onClose={() => setMoving(false)} />}
    </Page>
  );
}

interface Holder { user_id: string; name: string; main: boolean; status: string }
const useHolders = (id: string) => useQuery({ queryKey: ['setup-roles', 'people', id], queryFn: async () => (await act<{ people: Holder[] }>('list_people_of_role', { role_id: id })).people });
function People({ role, onMove }: { role: Role; onMove: () => void }) {
  const { data, error } = useHolders(role.id); const [all, setAll] = useState(false); const shown = all ? data : data?.slice(0, 8);
  return (
    <Side title="People" extra={Boolean(data?.length) && <Button size="small" onClick={onMove}>Move to another role</Button>}>
      {error ? <p className="rl-note">The people could not be loaded.</p> : !data ? <Skeleton active title={false} /> : !data.length ? <p className="rl-note">Nobody has this role.</p> : <ul className="rl-people">{shown!.map((p) => <li key={p.user_id}><Link to={`/workforce/staff/${p.user_id}?tab=access`}>{p.name}</Link>{(!p.main || p.status !== 'active') && <span>{[!p.main && 'Additional role', p.status === 'invited' && 'Invited', p.status === 'deactivated' && 'Inactive'].filter(Boolean).join(', ')}</span>}</li>)}</ul>}
      {data && data.length > 8 && !all && <Button size="small" onClick={() => setAll(true)}>Show all {data.length}</Button>}
    </Side>
  );
}
/** Deleting a role that people hold starts here too: they need another one first. */
function Move({ role, roles, onClose }: { role: Role; roles: Role[]; onClose: () => void }) {
  const { refresh } = useMeta(); const people = useHolders(role.id).data ?? []; const others = roles.filter((r) => r.id !== role.id && !r.retired).map((r) => ({ value: r.id, label: r.name }));
  return (
    <Ask title="Move to another role" ok="Move people" done="People moved" onClose={onClose} run={async (v) => { await act('move_role_holders', { role_id: role.id, to_role_id: v.to_role_id }); await refresh(); }}>
      <p className="rl-note">{count(people.length, 'person', 'people')} {people.length === 1 ? 'has' : 'have'} the role {role.name}: {people.map((p) => p.name).join(', ')}.</p>
      <Form.Item name="to_role_id" label="New role" extra="It takes the place of this role from their next page. Other roles they have stay." rules={need('New role')}><Select options={others} showSearch={searchBox(others.length)} /></Form.Item>
    </Ask>
  );
}
