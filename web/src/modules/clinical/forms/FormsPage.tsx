// Forms and screening tools: what is due across my members, and the library of forms to start.
import { FileAddOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Card, Input, Segmented, Space, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useClinical, type FormRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { Loadable, MemberLink, NoDueDate, PageHead, StatLine } from '../shared';
import { StartFormModal } from './StartForm';
import { ComplianceCard } from '../screening/ComplianceCard';
import { DataTable } from '../../../platform/DataTable';

interface DueItem { episode_id: string; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue: boolean; why?: string; authorization_id?: string | null }
const memberName = (r: DueItem) => [r.last_name, r.first_name].filter(Boolean).join(', ');

export function FormsPage() {
  const navigate = useNavigate();
  const { can } = useMeta();
  const [mine, setMine] = useState(true);
  const [category, setCategory] = useState('all');
  const [q, setQ] = useState('');
  const [start, setStart] = useState<{ formId?: string; memberId?: string; memberName?: string; episodeId?: string } | null>(null);
  const due = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', mine], `/assessments/due?withinDays=30${mine ? '&mine=true' : ''}`);
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published');
  const library = useMemo(() => (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && (category === 'all' || f.category === category) && (!q || f.name.toLowerCase().includes(q.toLowerCase()))), [forms.data, category, q]);
  const items = due.data?.items ?? [];
  const undated = items.filter((i) => !i.due_date).length;
  const overdue = items.filter((i) => i.overdue).length;
  return (
    <div className="ss-page">
      <PageHead title="Assessments and screenings"
        extra={<Space>{can('setup.customize') && <Button onClick={() => navigate('/setup/forms')}>Manage forms</Button>}<Button onClick={() => navigate('/forms/responses')}>Form responses</Button>{can('form_response.create') && <Button type="primary" icon={<FileAddOutlined />} onClick={() => setStart({})}>Start form</Button>}</Space>} />
      <StatLine items={[{ label: 'due in 30 days', value: items.length - undated }, { label: 'without a due date', value: undated, tone: undated ? 'warn' : undefined }, { label: 'overdue', value: overdue, tone: overdue ? 'bad' : undefined }]} />
      <Card size="small" title="Assessments due" className="ss-gap-bottom" extra={<Segmented size="small" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'mine', label: 'My members' }, { value: 'all', label: 'All' }]} />}>
        <Loadable query={due} isEmpty={(d) => d.items.length === 0} empty={<Typography.Text type="secondary">No assessments due</Typography.Text>}>
          {(d) => (
            <DataTable opens={null} size="small" rowKey={(r) => `${r.episode_id}-${r.kind}`} dataSource={d.items} pagination={{ pageSize: 10, hideOnSinglePage: true }}
              columns={[
                { title: 'Member', key: 'm', render: (_, r: DueItem) => <MemberLink id={r.member_id} name={memberName(r)} /> },
                { title: 'Assessment', key: 'k', render: (_, r: DueItem) => r.kind.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) },
                { title: 'Due', key: 'd', render: (_, r: DueItem) => (r.due_date ? <Space>{formatDate(r.due_date)}{r.overdue && <Tag color="red" icon={<WarningOutlined />}>Overdue</Tag>}</Space> : <NoDueDate item={r} />), sorter: (a: DueItem, b: DueItem) => (a.due_date ?? '').localeCompare(b.due_date ?? ''), defaultSortOrder: 'ascend' as const },
                { title: '', key: 'a', width: 110, render: (_, r: DueItem) => <Button size="small" onClick={() => setStart({ memberId: r.member_id, memberName: memberName(r), episodeId: r.episode_id })}>Start</Button> },
              ]} />
          )}
        </Loadable>
      </Card>
      <ComplianceCard />
      <Space wrap className="cl-toolbar">
        <Segmented value={category} onChange={(v) => setCategory(String(v))} options={[{ value: 'all', label: 'All' }, ...Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))]} />
        <Input.Search allowClear placeholder="Search forms" onChange={(e) => setQ(e.target.value)} className="cl-search" aria-label="Search forms" />
      </Space>
      <Loadable query={forms} isEmpty={() => library.length === 0} empty={<Typography.Text type="secondary">No forms</Typography.Text>}>
        {() => (
          <div className="cl-form-grid">
            {library.map((f) => {
              const blocked = Boolean(f.wording_pending || (f.license_confirm_needed && !f.license_confirmed_at));
              return (
                <Card key={f.id} size="small" className="cl-form-card" title={f.name} extra={<Tag>{CATEGORY_LABELS[f.category] ?? f.category}</Tag>}
                  actions={[<Tooltip key="s" title={blocked ? 'An administrator must confirm the form license first.' : undefined}><Button type="link" disabled={blocked || !can('form_response.create')} onClick={() => setStart({ formId: f.id })}>Start form</Button></Tooltip>]}>
                  <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} className="cl-form-desc">{f.description ?? ' '}</Typography.Paragraph>
                  <Space size={4} wrap>
                    <Tag>v{f.published_version}</Tag>
                    {(f.languages ?? []).includes('es') && <Tag>English, Spanish</Tag>}
                    {(f.who_may_fill ?? []).includes('member') && <Tag>Member can complete</Tag>}
                    {f.source_name && <Tag>{f.source_name}</Tag>}
                  </Space>
                </Card>
              );
            })}
          </div>
        )}
      </Loadable>
      {start && <StartFormModal open formId={start.formId} memberId={start.memberId} memberName={start.memberName} episodeId={start.episodeId} onClose={() => setStart(null)} />}
    </div>
  );
}
