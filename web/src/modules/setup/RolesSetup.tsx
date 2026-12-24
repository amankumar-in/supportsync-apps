import { CopyOutlined, DeleteOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Col, Collapse, Empty, Form, Input, List, Radio, Row, Space, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { GROUPS } from '../../shell/nav';
import { DataTable, useRowOpens } from '../../platform/DataTable';

interface Role { id: string; key: string; name: string; description: string | null; permissions: string[]; record_access: 'own' | 'team' | 'all'; system: boolean; people: number; assigned: boolean; retired: boolean; based_on: string | null; locks?: Record<string, string> }
interface Catalog { actions: string[]; objects: Array<{ key: string; label: string; group: string }>; special: Array<{ key: string; group: string; label: string }>; recordAccess: Array<{ key: string; label: string; description: string }> }
const ACTION_LABEL: Record<string, string> = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', import: 'Import' };

/** A permission that this role can never have stands there, locked, with the reason. */
function Tick({ on, lock, onChange, label, name }: { on: boolean; lock?: string; onChange: (on: boolean) => void; label?: string; name?: string }) {
  const box = <Checkbox aria-label={name} checked={on} disabled={Boolean(lock) && !on} onChange={(e) => onChange(e.target.checked)}>{label}{lock && label ? <> <LockOutlined aria-hidden /> <Typography.Text type="secondary">{lock}</Typography.Text></> : null}</Checkbox>;
  return lock && !label ? <Tooltip title={lock}>{box}</Tooltip> : box;
}

export function RolesSetup() {
  const rowOpens = useRowOpens<Role>();
  const { message, modal } = App.useApp();
  const { refresh } = useMeta();
  const client = useQueryClient();
  const roles = useQuery({ queryKey: ['setup-roles', 'all'], queryFn: () => api<{ roles: Role[]; new_locks: Record<string, string> }>('/api/setup/roles?retired=1') });
  const catalog = useQuery({ queryKey: ['permission-catalog'], queryFn: () => api<Catalog>('/api/permissions/catalog'), staleTime: Infinity });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ name: string; description: string; permissions: Set<string>; recordAccess: Role['record_access'] } | null>(null);
  /** The role a new one is copied from: a copy keeps its limits. */
  const [from, setFrom] = useState<Role | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const selected = roles.data?.roles.find((r) => r.id === selectedId) ?? null;

  useEffect(() => { if (!selectedId && roles.data?.roles[0] && !creating) setSelectedId(roles.data.roles[0].id); }, [roles.data, selectedId, creating]);
  useEffect(() => { if (selected && !creating) setDraft({ name: selected.name, description: selected.description ?? '', permissions: new Set(selected.permissions), recordAccess: selected.record_access }); }, [selected, creating]);

  // Limits of the role on screen. A new role has those of every role an agency makes, and those of the role it is copied from.
  const locks = useMemo(() => (creating ? { ...roles.data?.new_locks, ...from?.locks } : selected?.locks ?? {}), [creating, from, selected, roles.data]);
  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, objects: (catalog.data?.objects ?? []).filter((o) => o.group === g.key) })).filter((g) => g.objects.length), [catalog.data]);
  const specialGroups = useMemo(() => [...new Set((catalog.data?.special ?? []).map((s) => s.group))], [catalog.data]);
  const dirty = Boolean(draft && (creating || !selected || draft.name !== selected.name || draft.description !== (selected.description ?? '') || draft.recordAccess !== selected.record_access || draft.permissions.size !== selected.permissions.length || selected.permissions.some((p) => !draft.permissions.has(p))));

  const toggle = (keys: string[], on: boolean) => setDraft((d) => {
    if (!d) return d;
    const permissions = new Set(d.permissions);
    for (const key of keys) {
      if (on && locks[key]) continue;
      if (on) { permissions.add(key); if (!key.endsWith('.view') && /\.(create|edit|delete|import)$/.test(key)) permissions.add(key.replace(/\.[a-z]+$/, '.view')); }
      else { permissions.delete(key); if (key.endsWith('.view')) for (const a of ['create', 'edit', 'delete', 'import']) permissions.delete(key.replace(/\.view$/, `.${a}`)); }
    }
    return { ...d, permissions };
  });

  const save = async () => {
    if (!draft) return;
    if (draft.name.trim().length < 2) { message.error('Role name is required.'); return; }
    setBusy(true);
    try {
      const body = { name: draft.name.trim(), description: draft.description || null, permissions: [...draft.permissions], recordAccess: draft.recordAccess, ...(creating ? { basedOn: from?.key ?? null } : {}) };
      if (creating) { const created = await api<{ id: string }>('/api/setup/roles', { json: body }); setCreating(false); setSelectedId(created.id); }
      else await api(`/api/setup/roles/${selected!.id}`, { method: 'PATCH', json: body });
      await client.invalidateQueries({ queryKey: ['setup-roles'] });
      await refresh();
      message.success('Role saved');
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const startNew = (from?: Role) => { setCreating(true); setFrom(from ?? null); setSelectedId(null); const limits = { ...roles.data?.new_locks, ...from?.locks }; setDraft({ name: from ? `${from.name} (clone)` : '', description: from?.description ?? '', permissions: new Set((from?.permissions ?? []).filter((p) => !limits[p])), recordAccess: from?.record_access ?? 'own' }); };
  const remove = (role: Role) => modal.confirm({ title: role.assigned ? `Retire role “${role.name}”?` : `Delete role “${role.name}”?`, content: role.assigned ? 'Nobody can be given it anymore. It keeps its name in the audit log and can be restored.' : undefined, okText: role.assigned ? 'Retire' : 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/setup/roles/${role.id}`, { method: 'DELETE' }); setSelectedId(null); await client.invalidateQueries({ queryKey: ['setup-roles'] }); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete.'); } } });

  const restore = async (role: Role) => { try { await api(`/api/setup/roles/${role.id}/restore`, { json: {} }); await client.invalidateQueries({ queryKey: ['setup-roles'] }); message.success('Role restored'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not restore.'); } };

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Roles and permissions</Typography.Title></div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => startNew()}>New role</Button>
      </header>
      <div className="ss-setup">
        <Card size="small" className="ss-setup-nav" loading={roles.isLoading}>
          <List
            size="small" dataSource={roles.data?.roles ?? []}
            renderItem={(role) => (
              <List.Item {...rowOpens(role, { run: (r) => { setCreating(false); setSelectedId(r.id); } })} className={role.id === selectedId ? 'ss-opens ss-here' : 'ss-opens'}>
                <List.Item.Meta title={role.name} description={`${role.people} ${role.people === 1 ? 'person' : 'people'}${role.system ? '' : ' · custom'}${role.retired ? ' · retired' : ''}`} />
              </List.Item>
            )}
          />
        </Card>
        {!draft ? <Empty description="Select a role" /> : (
          <div>
            <Card title={creating ? 'New role' : selected?.name} extra={<Space>{selected && !creating && !selected.retired && <Button icon={<CopyOutlined />} onClick={() => startNew(selected)}>Clone</Button>}{selected && !selected.system && !creating && !selected.retired && <Button danger icon={<DeleteOutlined />} onClick={() => remove(selected)}>{selected.assigned ? 'Retire' : 'Delete'}</Button>}{selected?.retired && !creating ? <Button type="primary" onClick={() => void restore(selected)}>Restore</Button> : <Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save</Button>}</Space>}>
              <Form layout="vertical">
                <Row gutter={16}>
                  <Col xs={24} md={10}><Form.Item label="Role name" required><Input value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Form.Item></Col>
                  <Col xs={24} md={14}><Form.Item label="Description"><Input value={draft.description} maxLength={400} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Form.Item></Col>
                </Row>
                <Form.Item label="Record access">
                  <Radio.Group value={draft.recordAccess} onChange={(e) => setDraft({ ...draft, recordAccess: e.target.value })}>
                    <Space orientation="vertical">{(catalog.data?.recordAccess ?? []).map((r) => <Radio key={r.key} value={r.key}><strong>{r.label}</strong> <Typography.Text type="secondary">{r.description}</Typography.Text></Radio>)}</Space>
                  </Radio.Group>
                </Form.Item>
              </Form>
            </Card>
            <Card title="Object permissions" className="ss-gap-top" loading={catalog.isLoading}>
              <Collapse
                defaultActiveKey={groups.slice(0, 3).map((g) => g.key)}
                items={groups.map((group) => {
                  const all = group.objects.flatMap((o) => catalog.data!.actions.map((a) => `${o.key}.${a}`));
                  const on = all.filter((k) => draft.permissions.has(k)).length;
                  return {
                    key: group.key,
                    label: <Space>{group.label}<Tag>{on === 0 ? 'No access' : on === all.length ? 'Full access' : 'Partial access'}</Tag></Space>,
                    extra: <Space onClick={(e) => e.stopPropagation()}><Button size="small" type="link" onClick={() => toggle(all, true)}>All</Button><Button size="small" type="link" onClick={() => toggle(all, false)}>None</Button></Space>,
                    children: (
                      <DataTable opens={null} size="small" className="ss-perm-grid" pagination={false} rowKey="key" dataSource={group.objects} scroll={{ x: 'max-content' }}
                        columns={[
                          { title: 'Record type', dataIndex: 'label' },
                          ...catalog.data!.actions.map((action) => ({ title: ACTION_LABEL[action] ?? action, key: action, width: 90, align: 'center' as const, render: (_: unknown, row: { key: string; label: string }) => <Tick name={`${ACTION_LABEL[action]} ${row.label}`} lock={locks[`${row.key}.${action}`]} on={draft.permissions.has(`${row.key}.${action}`)} onChange={(on) => toggle([`${row.key}.${action}`], on)} /> })),
                        ]}
                      />
                    ),
                  };
                })}
              />
            </Card>
            <Card title="System permissions" className="ss-gap-top" loading={catalog.isLoading}>
              {specialGroups.map((group) => (
                <div key={group} className="ss-gap-bottom">
                  <Typography.Text strong>{group}</Typography.Text>
                  <Row>{(catalog.data?.special ?? []).filter((s) => s.group === group).map((s) => <Col xs={24} lg={12} key={s.key}><Tick lock={locks[s.key]} on={draft.permissions.has(s.key)} onChange={(on) => toggle([s.key], on)} label={s.label} /></Col>)}</Row>
                </div>
              ))}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
