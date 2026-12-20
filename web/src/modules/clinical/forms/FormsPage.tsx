// Forms and screening tools: what is due across my members, and the library of forms to start.
import { FileAddOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Card, Input, Segmented, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useClinical, type FormRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { Loadable, MemberLink, PageHead, StatTile } from '../shared';
import { StartFormModal } from './StartForm';

interface DueItem { episode_id: string; member_id: string; member_name?: string; due_date: string; kind: string; overdue: boolean }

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
  const overdue = items.filter((i) => i.overdue).length;
  return (
    <div className="ss-page">
      <PageHead title="Forms and screening tools" sub="Start a screening, assessment, consent or intake form for a member, or send them a link to fill it themselves."
        extra={<Space>{can('setup.customize') && <Button onClick={() => navigate('/setup/forms')}>Manage forms</Button>}<Button onClick={() => navigate('/forms/responses')}>Completed forms</Button>{can('form_response.create') && <Button type="primary" icon={<FileAddOutlined />} onClick={() => setStart({})}>Start a form</Button>}</Space>} />
      <div className="cl-tiles">
        <StatTile label="Due in the next 30 days" value={items.length} />
        <StatTile label="Overdue" value={overdue} tone={overdue ? 'bad' : 'good'} />
      </div>
      <Card size="small" title="Assessments due" className="ss-gap-bottom" extra={<Segmented size="small" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'mine', label: 'My members' }, { value: 'all', label: 'Everyone' }]} />}>
        <Loadable query={due} isEmpty={(d) => d.items.length === 0} empty={<Typography.Text type="secondary">Nothing is due in the next 30 days.</Typography.Text>}>
          {(d) => (
            <Table size="small" rowKey={(r) => `${r.episode_id}-${r.kind}`} dataSource={d.items} pagination={{ pageSize: 10, hideOnSinglePage: true }}
              columns={[
                { title: 'Member', key: 'm', render: (_, r: DueItem) => <MemberLink id={r.member_id} name={r.member_name} /> },
                { title: 'What', key: 'k', render: (_, r: DueItem) => r.kind.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) },
                { title: 'Due', key: 'd', render: (_, r: DueItem) => <Space>{formatDate(r.due_date)}{r.overdue && <Tag color="red" icon={<WarningOutlined />}>Overdue</Tag>}</Space>, sorter: (a: DueItem, b: DueItem) => a.due_date.localeCompare(b.due_date), defaultSortOrder: 'ascend' as const },
                { title: '', key: 'a', width: 110, render: (_, r: DueItem) => <Button size="small" onClick={() => setStart({ memberId: r.member_id, memberName: r.member_name, episodeId: r.episode_id })}>Start</Button> },
              ]} />
          )}
        </Loadable>
      </Card>
      <Space wrap className="cl-toolbar">
        <Segmented value={category} onChange={(v) => setCategory(String(v))} options={[{ value: 'all', label: 'All' }, ...Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))]} />
        <Input.Search allowClear placeholder="Find a form" onChange={(e) => setQ(e.target.value)} className="cl-search" aria-label="Find a form" />
      </Space>
      <Loadable query={forms} isEmpty={() => library.length === 0} empty={<Typography.Text type="secondary">No forms match.</Typography.Text>}>
        {() => (
          <div className="cl-form-grid">
            {library.map((f) => {
              const blocked = Boolean(f.wording_pending || (f.license_confirm_needed && !f.license_confirmed_at));
              return (
                <Card key={f.id} size="small" className="cl-form-card" title={f.name} extra={<Tag>{CATEGORY_LABELS[f.category] ?? f.category}</Tag>}
                  actions={[<Tooltip key="s" title={blocked ? 'An administrator must confirm this form\'s terms first.' : undefined}><Button type="link" disabled={blocked || !can('form_response.create')} onClick={() => setStart({ formId: f.id })}>Start for a member</Button></Tooltip>]}>
                  <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} className="cl-form-desc">{f.description ?? ' '}</Typography.Paragraph>
                  <Space size={4} wrap>
                    <Tag>Version {f.published_version}</Tag>
                    {(f.languages ?? []).includes('es') && <Tag>English and Spanish</Tag>}
                    {(f.who_may_fill ?? []).includes('member') && <Tag>Members can fill it</Tag>}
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
