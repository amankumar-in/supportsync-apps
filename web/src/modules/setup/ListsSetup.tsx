import { ArrowDownOutlined, ArrowUpOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Empty, Input, List, Select, Space, Switch, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useRowOpens } from '../../platform/DataTable';
import type { PicklistOption } from '../../lib/types';

const COLORS = ['default', 'blue', 'cyan', 'green', 'gold', 'orange', 'red', 'geekblue', 'magenta', 'volcano', 'lime'];

export function ListsSetup() {
  const rowOpens = useRowOpens<{ key: string }>();
  const { meta, refresh } = useMeta();
  const { message, modal } = App.useApp();
  const [search, setSearch] = useState('');
  // ?list=task_type opens that list straight away (links from other setup pages).
  const [key, setKey] = useState<string | null>(() => new URLSearchParams(window.location.search).get('list'));
  const [options, setOptions] = useState<PicklistOption[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const lists = meta.picklists.filter((p) => p.label.toLowerCase().includes(search.toLowerCase()));
  const current = meta.picklists.find((p) => p.key === key) ?? null;
  const usedBy = current ? meta.objects.flatMap((o) => o.fields.filter((f) => f.picklist === current.key).map((f) => `${o.label}: ${f.label}`)) : [];

  useEffect(() => { if (current) { setOptions(current.options.map((o) => ({ ...o }))); setDirty(false); } }, [current]);
  const change = (index: number, patch: Partial<PicklistOption>) => { setOptions(options.map((o, i) => (i === index ? { ...o, ...patch } : o))); setDirty(true); };
  const move = (index: number, delta: number) => { const next = [...options]; const target = index + delta; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target]!, next[index]!]; setOptions(next); setDirty(true); };
  const save = async () => {
    if (!current) return;
    if (options.some((o) => !o.label.trim())) { message.error('Option label is required.'); return; }
    setBusy(true);
    try { await api(`/api/setup/picklists/${encodeURIComponent(current.key)}`, { method: 'PUT', json: { options } }); await refresh(); setDirty(false); message.success('Picklist saved'); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const reset = () => modal.confirm({ title: 'Reset to standard values?', content: 'Added options become inactive. Labels, colors and order return to the standard.', okText: 'Reset', onOk: async () => { await api(`/api/setup/picklists/${encodeURIComponent(current!.key)}`, { method: 'DELETE' }); await refresh(); } });
  const pick = (next: string) => { if (dirty) modal.confirm({ title: 'Discard unsaved changes?', okText: 'Discard', onOk: () => setKey(next) }); else setKey(next); };

  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Picklists</Typography.Title></div></header>
      <div className="ss-setup">
        <Card size="small" className="ss-setup-nav">
          <Input allowClear placeholder="Search picklists" value={search} onChange={(e) => setSearch(e.target.value)} className="ss-gap-bottom" />
          <div className="ss-column-list">
            <List size="small" dataSource={lists} renderItem={(p) => (
              <List.Item {...rowOpens(p, { run: (x) => pick(x.key) })} className={p.key === key ? 'ss-opens ss-notice-unread' : 'ss-opens'}>
                <span>{p.label} {p.locked && <LockOutlined aria-label="Locked picklist" />}</span><Typography.Text type="secondary">{p.options.filter((o) => o.active !== false).length}</Typography.Text>
              </List.Item>
            )} />
          </div>
        </Card>
        {!current ? <Empty description="Select a picklist" /> : (
          <Card title={current.label} extra={current.locked ? <Tag icon={<LockOutlined />}>Locked</Tag> : <Space><Button onClick={reset}>Reset to standard</Button><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save</Button></Space>}>
            {usedBy.length > 0 && <Typography.Paragraph type="secondary">Used in: {usedBy.join(' · ')}</Typography.Paragraph>}
            {options.map((option, index) => (
              <div className="ss-option-row" key={option.value || `new-${index}`}>
                <Tag color={option.color && option.color !== 'default' ? option.color : undefined}>{index + 1}</Tag>
                <Input value={option.label} disabled={current.locked} maxLength={120} aria-label={`Option ${index + 1} label`} onChange={(e) => change(index, { label: e.target.value })} />
                <Select className="ss-hide-mobile" value={option.color ?? 'default'} disabled={current.locked} aria-label="Color" onChange={(color) => change(index, { color })} options={COLORS.map((c) => ({ value: c, label: c === 'default' ? 'No color' : c[0]!.toUpperCase() + c.slice(1) }))} />
                <Switch checked={option.active !== false} disabled={current.locked} checkedChildren="Active" unCheckedChildren="Inactive" onChange={(active) => change(index, { active })} />
                <Space.Compact className="ss-hide-mobile"><Button icon={<ArrowUpOutlined />} disabled={current.locked || index === 0} aria-label="Move up" onClick={() => move(index, -1)} /><Button icon={<ArrowDownOutlined />} disabled={current.locked || index === options.length - 1} aria-label="Move down" onClick={() => move(index, 1)} /></Space.Compact>
                <span />
              </div>
            ))}
            {!current.locked && <Button icon={<PlusOutlined />} onClick={() => { setOptions([...options, { value: '', label: '', active: true }]); setDirty(true); }}>Add option</Button>}
            {!current.locked && <Typography.Paragraph type="secondary" className="ss-gap-top">Inactive options stay on existing records and can't be selected on new ones.</Typography.Paragraph>}
          </Card>
        )}
      </div>
    </div>
  );
}
