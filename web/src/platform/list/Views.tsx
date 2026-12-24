// A saved view: its name and who sees it (precedent: Salesforce list views). What it shows comes from the list as it stands.
import { useQuery } from '@tanstack/react-query';
import { App, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { SavedView, ViewConfig } from '../../lib/types';
import { Choose, searchBox } from '../../ui/Choose';

type Who = 'me' | 'team' | 'all';
/** Whoever customizes the product shares any list with everyone; whoever runs compliance shares its registers. The server decides the same way. */
export const sharesWithAll = (can: (p: string) => boolean, def?: { group?: string }) => can('setup.customize') || (def?.group === 'compliance' && can('compliance.manage'));
export function ViewDialog({ object, view, name = '', config, onClose, onSaved }: { object: string; /** The view to rename or share; without it a new one is made. */ view?: SavedView; name?: string; config: ViewConfig; onClose: () => void; onSaved: (id: string) => void }) {
  const { can, meta, object: typeOf } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm<{ name: string; who: Who; teams?: string[]; roles?: string[]; locked?: boolean }>(); const [busy, setBusy] = useState(false); const who = Form.useWatch('who', form);
  const admin = can('setup.customize'); const everyone = sharesWithAll(can, typeOf(object)); const own = meta.teams.find((t) => t.id === meta.membership.team_id); const teams = admin ? meta.teams : own ? [own] : [];
  const options = [{ value: 'me' as const, label: 'Only me' }, ...(teams.length ? [{ value: 'team' as const, label: teams.length === 1 ? teams[0]!.name : 'Teams' }] : []), ...(everyone ? [{ value: 'all' as const, label: 'Everyone' }] : [])];
  const roles = useQuery({ queryKey: ['setup-roles'], enabled: admin && who === 'all', queryFn: () => api<{ roles: Array<{ key: string; name: string }> }>('/api/setup/roles') }).data?.roles ?? [];
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); const team_ids = v.who === 'team' ? (teams.length === 1 ? [teams[0]!.id] : v.teams ?? []) : null; const { forRoles: _r, locked: _l, ...shows } = view?.config ?? config; const all = admin && v.who === 'all'; if (!all) delete shows.forEveryone;
    const next: ViewConfig = { ...shows, ...(all && v.roles?.length ? { forRoles: v.roles } : {}), ...(all && v.locked ? { locked: true } : {}) }; const json = { name: v.name, shared: v.who === 'all', team_ids };
    try {
      const id = view ? (await api(`/api/views/${view.id}`, { method: 'PATCH', json: { ...json, config: next } }), view.id) : (await api<SavedView>(`/api/o/${object}/views`, { json: { ...json, config: next } })).id;
      void message.success('View saved'); onSaved(id); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save view.'); setBusy(false); }
  };
  return (
    <Modal open title={view ? 'Edit view' : 'New view'} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: view?.name ?? name, who: view?.shared ? 'all' : view?.team_ids?.length ? 'team' : 'me', teams: view?.team_ids ?? (own ? [own.id] : []), roles: view?.config.forRoles ?? [], locked: Boolean(view?.config.locked) }}>
        <Form.Item name="name" label="View name" rules={[{ required: true, whitespace: true, message: 'View name is required.' }]}><Input maxLength={80} autoFocus onPressEnter={() => void save()} /></Form.Item>
        <Form.Item name="who" label="Visible to" required hidden={options.length === 1}><Choose options={options} /></Form.Item>
        {who === 'team' && teams.length > 1 && <Form.Item name="teams" label="Teams" rules={[{ required: true, message: 'Team is required.' }]}><Select mode="multiple" showSearch={searchBox(teams.length)} options={teams.map((t) => ({ value: t.id, label: t.name }))} placeholder="Select" /></Form.Item>}
        {admin && who === 'all' && <><Form.Item name="roles" label="Default view for" extra="A person’s own default comes first"><Select mode="multiple" allowClear placeholder="No role" showSearch={searchBox(roles.length)} options={roles.map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>
          <Form.Item name="locked" valuePropName="checked"><Checkbox>Lock: it can be copied, not changed</Checkbox></Form.Item></>}
      </Form>
    </Modal>
  );
}
