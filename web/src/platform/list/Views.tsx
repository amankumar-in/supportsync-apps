// A saved view: its name and who sees it (precedent: Salesforce list views). What it shows comes from the list as it stands.
import { App, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { SavedView, ViewConfig } from '../../lib/types';
import { Choose, searchBox } from '../../ui/Choose';

type Who = 'me' | 'team' | 'all';
/** Whoever customizes the product shares any list with everyone; whoever runs compliance shares its registers. The server decides the same way. */
export const sharesWithAll = (can: (p: string) => boolean, def?: { group?: string }) => can('setup.customize') || (def?.group === 'compliance' && can('compliance.manage'));
export function ViewDialog({ object, view, name = '', config, onClose, onSaved }: { object: string; /** The view to rename or share; without it a new one is made. */ view?: SavedView; name?: string; config: ViewConfig; onClose: () => void; onSaved: (id: string) => void }) {
  const { can, meta, object: typeOf } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm<{ name: string; who: Who; teams?: string[] }>(); const [busy, setBusy] = useState(false); const who = Form.useWatch('who', form);
  const admin = can('setup.customize'); const everyone = sharesWithAll(can, typeOf(object)); const own = meta.teams.find((t) => t.id === meta.membership.team_id); const teams = admin ? meta.teams : own ? [own] : [];
  const options = [{ value: 'me' as const, label: 'Only me' }, ...(teams.length ? [{ value: 'team' as const, label: teams.length === 1 ? teams[0]!.name : 'Teams' }] : []), ...(everyone ? [{ value: 'all' as const, label: 'Everyone' }] : [])];
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); const team_ids = v.who === 'team' ? (teams.length === 1 ? [teams[0]!.id] : v.teams ?? []) : null; const json = { name: v.name, shared: v.who === 'all', team_ids };
    try {
      const id = view ? (await api(`/api/views/${view.id}`, { method: 'PATCH', json }), view.id) : (await api<SavedView>(`/api/o/${object}/views`, { json: { ...json, config } })).id;
      void message.success('View saved'); onSaved(id); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save view.'); setBusy(false); }
  };
  return (
    <Modal open title={view ? 'Edit view' : 'New view'} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: view?.name ?? name, who: view?.shared ? 'all' : view?.team_ids?.length ? 'team' : 'me', teams: view?.team_ids ?? (own ? [own.id] : []) }}>
        <Form.Item name="name" label="View name" rules={[{ required: true, whitespace: true, message: 'View name is required.' }]}><Input maxLength={80} autoFocus onPressEnter={() => void save()} /></Form.Item>
        <Form.Item name="who" label="Visible to" required hidden={options.length === 1}><Choose options={options} /></Form.Item>
        {who === 'team' && teams.length > 1 && <Form.Item name="teams" label="Teams" rules={[{ required: true, message: 'Team is required.' }]}><Select mode="multiple" showSearch={searchBox(teams.length)} options={teams.map((t) => ({ value: t.id, label: t.name }))} placeholder="Select" /></Form.Item>}
      </Form>
    </Modal>
  );
}
