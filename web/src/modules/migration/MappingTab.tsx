// The field mapping of every file, version by version, with real rows beside the fields. Precedent: Flatfile mapping; research PL-222.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Col, Form, Grid, Input, Menu, Modal, Row, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { Loadable } from '../clinical/shared';
import { ColumnTable } from '../imports/ColumnTable';
import type { ColumnMap } from '../imports/data';
import { NewField, type NewFor } from '../imports/NewField';
import { useMeta } from '../../lib/meta';
import { Section } from './bits';
import { useMigration, type Detail, type MappingView, type Sheet, type View } from './data';
import { Facts, Nothing, Status as Tag } from '../../ui/Page';

export function MappingTab({ view, detail }: { view: View; detail: Detail }) {
  const p = view.project; const wide = Boolean(Grid.useBreakpoint().md); const { step, busy, problem } = useMigration(p.id); const [version, setVersion] = useState<number | null>(null); const [at, setAt] = useState<string | null>(null); const [publishing, setPublishing] = useState(false); const [reason, setReason] = useState(''); const lead = (view.lead || view.my_slots.includes('owner')) && !p.closed_at && !p.signed_off_at;
  const query = useQuery({ queryKey: ['migration', p.id, 'mapping', version, detail.mapping?.version, detail.mapping?.state], queryFn: () => act<MappingView>('get_migration_mapping', { migration_id: p.id, version }) }); const files = detail.files.filter((f) => f.kind === 'table' && !f.replaced_by);
  const start = () => void step('start_migration_mapping'); const stale = detail.mapping?.state === 'published' && files.some((f) => f.object && !query.data?.sheets.some((s) => s.file_id === f.id));
  return (
    <Loadable query={query}>{(m) => {
      if (!m.mapping) return <Nothing title={files.length ? 'No field mapping' : 'No spreadsheets'}>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}{lead && files.length > 0 && <Button type="primary" loading={busy !== null} onClick={start}>Start mapping</Button>}</Nothing>;
      const draft = m.mapping.state === 'draft' && version === null; const editable = draft && lead && wide; const sheet = m.sheets.find((s) => s.file_name === at) ?? (at === 'staff' ? null : m.sheets[0] ?? null); const left = m.sheets.reduce((n, s) => n + s.problems.length, 0); const nav = [...m.sheets.map((s) => ({ key: s.file_name, label: draft && s.problems.length ? `${s.label} (${s.problems.length})` : s.label })), { key: 'staff', label: 'Staff names' }];
      return (
        <>
          {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
          <div className="im-bar"><Select className="im-match" aria-label="Version" value={version ?? m.mapping.version} onChange={(v) => setVersion(v === m.versions[0]?.version ? null : v)} options={m.versions.map((v) => ({ value: v.version, label: `Version ${v.version}${v.state === 'draft' ? ' (draft)' : ''}` }))} /><Typography.Text type="secondary">{[m.mapping.author_name, m.mapping.published_at ? formatDateTime(m.mapping.published_at) : null, m.mapping.reason].filter(Boolean).join(' · ')}</Typography.Text><span className="ss-toolbar-spacer" />
            {lead && !draft && version === null && <Button type={stale ? 'primary' : 'default'} loading={busy !== null} onClick={start}>Edit mapping</Button>}{lead && draft && <Button type="primary" disabled={left > 0} onClick={() => setPublishing(true)}>Publish version {m.mapping.version}</Button>}</div>
          {!wide && draft && <Alert type="info" showIcon className="ss-gap-bottom" title="Field mapping needs a wider screen." />}
          <Row gutter={[24, 0]}>
            <Col xs={24} md={6} xl={5}>{wide ? <Menu mode="inline" selectedKeys={[sheet?.file_name ?? 'staff']} onClick={(e) => setAt(e.key)} items={nav} /> : <Select className="ss-full ss-gap-bottom" aria-label="File" value={sheet?.file_name ?? 'staff'} onChange={setAt} options={[...m.sheets.map((s) => ({ value: s.file_name, label: s.label })), { value: 'staff', label: 'Staff names' }]} />}</Col>
            <Col xs={24} md={18} xl={19}>{sheet ? <SheetEditor key={sheet.file_name} sheet={sheet} editable={editable} busy={busy !== null} onSave={(columns, special) => step('set_migration_sheet', { file_name: sheet.file_name, object: sheet.object, columns, special })} /> : <StaffNames id={p.id} lead={lead} />}</Col>
          </Row>
          <Modal open={publishing} title={`Publish version ${m.mapping.version}`} okText="Publish" okButtonProps={{ disabled: m.mapping.version > 1 && !reason.trim(), loading: busy !== null }} onCancel={() => setPublishing(false)} onOk={async () => { if (await step('publish_migration_mapping', { reason })) { setPublishing(false); setReason(''); } }} width={440} destroyOnHidden><Form layout="vertical"><Form.Item label="What changed" required={m.mapping.version > 1}><Input.TextArea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Form.Item></Form></Modal>
        </>
      );
    }}</Loadable>
  );
}
function SheetEditor({ sheet: s, editable, busy, onSave }: { sheet: Sheet; editable: boolean; busy: boolean; onSave: (columns: ColumnMap[], special: Record<string, string>) => Promise<unknown> }) {
  const { can } = useMeta(); const [adding, setAdding] = useState<NewFor | null>(null); const change = (column: string, patch: Partial<ColumnMap>) => onSave(s.columns.map((c) => (c.column === column ? (patch.field !== undefined && patch.field !== c.field ? { column, field: patch.field } : { ...c, ...patch }) : c)), s.special); const usedAs = (h: string) => s.specials.filter((x) => s.special[x.key] === h).map((x) => x.label).join(', ') || undefined;
  return (
    <>
      {s.problems.length > 0 && editable && <Alert type="warning" showIcon className="ss-gap-bottom" title={s.problems.join(' ')} />}
      <Section title={s.name}>
        {editable ? <Form layout="vertical"><Row gutter={16}>{s.specials.map((x) => <Col key={x.key} xs={24} sm={12} xl={8}><Form.Item label={x.label} required={x.key === 'external_id' || (x.key === 'file' && s.object === 'legacy_record')}><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Column" value={s.special[x.key]} onChange={(v) => void onSave(s.columns, Object.fromEntries(Object.entries({ ...s.special, [x.key]: v }).filter(([, y]) => y)) as Record<string, string>)} options={s.headers.map((h) => ({ value: h, label: h }))} /></Form.Item></Col>)}</Row></Form> : <Facts items={s.specials.filter((x) => s.special[x.key]).map((x) => [x.label, s.special[x.key]] as [string, string])} />}
        {adding && <NewField object={s.object} from={adding} onClose={() => setAdding(null)} onAdded={(key) => onSave(s.columns.map((c) => (c.column === adding.column ? { column: c.column, field: key } : c)), s.special)} />}
        <ColumnTable reasons onNew={editable && can('setup.customize') && !s.object.startsWith('legacy_') ? setAdding : undefined} rows={s.rows} busy={busy} readOnly={!editable} options={s.options} fields={s.fields.map((f) => ({ value: f.key, label: f.label, type: f.type, required: f.required }))} onChange={(column, patch) => void change(column, patch)} columns={s.columns.map((c) => { const p = s.profile[c.column]; return { column: c.column, samples: p?.samples ?? [], filled: p?.filled ?? 0, distinct: p?.distinct ?? 0, map: c, words: s.words[c.column] ?? [], ask_date_order: Boolean((p?.dates?.ambiguous || p?.dates?.mixed) && !c.date_order), used: usedAs(c.column) }; })} />
      </Section>
      {s.preview.length > 0 && <Section title="First rows"><DataTable<string[]> rowKey={(r) => r.join('|')} size="small" pagination={false} opens={null} dataSource={s.preview} scroll={{ x: 'max-content' }} columns={s.headers.map((h, i) => ({ title: <>{h}<div className="im-sample">{s.fields.find((f) => f.key === s.columns.find((c) => c.column === h)?.field)?.label ?? usedAs(h) ?? 'Not imported'}</div></>, key: h, render: (_: unknown, r: string[]) => <span className="im-cell">{r[i]}</span> }))} /></Section>}
    </>
  );
}
interface StaffRow { source: string; count: number; name: string | null; user_id: string | null; historical: boolean; suggested: string | null }
function StaffNames({ id, lead }: { id: string; lead: boolean }) {
  const { step, busy, problem } = useMigration(id); const query = useQuery({ queryKey: ['migration', id, 'staff'], queryFn: () => act<{ staff: StaffRow[] }>('list_migration_staff', { migration_id: id }) });
  return <>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Loadable query={query}>{({ staff }) => <DataTable<StaffRow> rowKey="source" size="middle" pagination={{ pageSize: 50, hideOnSinglePage: true }} opens={null} loading={busy !== null} dataSource={staff} locale={{ emptyText: 'No staff names' }} scroll={{ x: 'max-content' }} columns={[
    { title: 'Name in the export', render: (_, s) => <><strong>{s.source}</strong><div className="im-sample">{formatNumber(s.count)} times</div></> }, { title: 'Staff', width: 320, render: (_, s) => (s.historical ? <Space><Tag tone="none">Former staff</Tag>{s.name}</Space> : <UserInput disabled={!lead} value={s.user_id ?? undefined} onChange={(v) => { if (v) void step('match_migration_staff', { source: s.source, user_id: v }); }} />) },
    ...(lead ? [{ title: '', key: 'do', render: (_: unknown, s: StaffRow) => <Space>{s.suggested && !s.user_id && <Button size="small" onClick={() => void step('match_migration_staff', { source: s.source, user_id: s.suggested })}>Accept match</Button>}{!s.user_id && <Button size="small" onClick={() => void step('match_migration_staff', { source: s.source, former: true })}>Former staff</Button>}</Space> }] : []),
  ]} />}</Loadable></>;
}
