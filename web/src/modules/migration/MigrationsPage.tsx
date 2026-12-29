// Admin › Prior system migration: the agency's moves from the systems it used before. Precedents: Salesforce Setup lists and Flatfile Spaces.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { useMeta } from '../../lib/meta';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { errorText } from '../imports/data';
import type { Listed } from './data';
import { StageTag, ZoneSelect } from './bits';
import { StagesDialog } from './StagesDialog';
import { MoreActions, Nothing, Status as Tag } from '../../ui/Page';
import { PartsFrame } from '../../platform/PartsFrame';
import { Icon } from '../../ui/Icon';

interface List { migrations: Listed[]; can_create: boolean; can_setup: boolean; templates: Array<{ id: string; source_system: string; name: string }> }
export function MigrationsPage() {
  const phone = useSize() === 'phone'; const [adding, setAdding] = useState(false); const [stages, setStages] = useState(false); const { data, isLoading, error, refetch } = useQuery({ queryKey: ['migrations'], queryFn: () => act<List>('list_migrations', {}) }); if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  return (
    <PartsFrame title="Prior system migration" actions={<>{data?.can_setup && <MoreActions items={[{ key: 'stages', label: 'Stages', onClick: () => setStages(true) }]} />}{data?.can_create && data.migrations.length > 0 && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>{phone ? 'New' : 'New migration'}</Button>}</>}>
      {!isLoading && !data?.migrations.length ? <Nothing title="No migrations" sign="file" action={data?.can_create ? <Button type="primary" onClick={() => setAdding(true)}>New migration</Button> : undefined}>A migration moves everything from the system you used before: a trial run, a review and four approvals before anything counts.</Nothing> : <DataTable<Listed> cards={['Stage', 'Cutover date', 'To review', 'Exceptions', 'Lead']} rowKey="id" loading={isLoading} dataSource={data?.migrations ?? []} opens={{ to: (m) => `/migrations/${m.id}` }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No migrations' }} columns={[
        { title: 'Name', render: (_, m) => <strong>{m.name}</strong> }, { title: 'Prior system', dataIndex: 'source_system' }, { title: 'Stage', render: (_, m) => <StageTag stage={m.stage} label={m.stage_label} /> }, { title: 'Data', render: (_, m) => (m.kind === 'real' ? <Tag tone="info">Real</Tag> : <Tag tone="none">Fictional</Tag>) }, { title: 'Cutover date', render: (_, m) => formatDate(m.cutover_on) }, { title: 'To review', align: 'right', render: (_, m) => formatNumber(m.review || null) }, { title: 'Exceptions', align: 'right', render: (_, m) => formatNumber(m.exceptions || null) }, { title: 'Lead', dataIndex: 'lead' },
      ]} />}
      {stages && <StagesDialog onClose={() => setStages(false)} />}{adding && data && <NewMigration templates={data.templates} onClose={() => setAdding(false)} />}
    </PartsFrame>
  );
}
function NewMigration({ templates, onClose }: { templates: List['templates']; onClose: () => void }) {
  const [form] = Form.useForm(); const { meta } = useMeta(); const navigate = useNavigate(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { const r = await act<{ id: string }>('create_migration', v); navigate(`/migrations/${r.id}`); } catch (e) { setError(errorText(e)); setBusy(false); } };
  return (
    <Modal open title="New migration" okText="Create" confirmLoading={busy} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" initialValues={{ source_zone: meta.agency.timezone, lead_id: meta.user.id }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="source_system" label="Prior system" rules={[{ required: true, whitespace: true, message: 'Prior system is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="source_zone" label="Time zone of the prior system"><ZoneSelect /></Form.Item><Form.Item name="lead_id" label="Migration lead"><UserInput /></Form.Item><Form.Item name="cutover_on" label="Cutover date"><DateInput /></Form.Item>
        {templates.length > 0 && <Form.Item name="template_id" label="Template"><Select allowClear options={templates.map((t) => ({ value: t.id, label: `${t.source_system}: ${t.name}` }))} /></Form.Item>}
      </Form>
    </Modal>
  );
}
