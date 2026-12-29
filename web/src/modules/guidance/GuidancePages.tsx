// Documents › Guidance: the rules the product works from, searchable without the assistant. Precedent: UpToDate's topic list and
// reader (edition and date beside the title, search inside, a link to the publisher).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Input, Pagination, Select, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/guidance.css';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page, Status } from '../../ui/Page';

interface Source { id: string; title: string; issuer: string; label: string; label_name?: string; number: string | null; edition: string; plan: string | null; url: string | null; language: string; checked_on: string | null; caution: string | null; pages: number; restricted: boolean }
interface Hit { source_id: string; title: string; issuer: string; label: string; edition: string; page: number | null; text: string; caution: string | null; link: string }
export const LABEL_COLOR: Record<string, string | undefined> = { law: 'red', Law: 'red', state: 'blue', 'State policy': 'blue', plan: 'green', 'Health plan': 'green', 'Agency policy': 'purple' };

/** The question's words, marked in the passage. Short words are left alone. */
function Marked({ text, words }: { text: string; words: string }) {
  const list = [...new Set(words.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !['the', 'and', 'for', 'does', 'have', 'with', 'what', 'when', 'how'].includes(w)); if (!list.length) return <>{text}</>;
  const parts = text.split(new RegExp(`((?<![\\p{L}\\p{N}])(?:${list.join('|')})[\\p{L}]{0,3})`, 'giu')); return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

export function GuidancePage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const q = params.get('q') ?? ''; const plan = params.get('plan'); const [text, setText] = useState(q); const set = (next: Record<string, string | null>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const list = useQuery({ queryKey: ['guidance', 'list'], queryFn: () => act<{ sources: Source[] }>('list_guidance_sources', {}) }); const found = useQuery({ queryKey: ['guidance', 'search', q, plan], queryFn: () => act<{ hits: Hit[] }>('search_guidance', { question: q, plan, limit: 20 }), enabled: q.length > 2, placeholderData: keepPreviousData });
  if (list.error) return <LoadError page error={list.error} onRetry={() => void list.refetch()} />; const sources = list.data?.sources ?? []; const plans = [...new Set(sources.map((s) => s.plan).filter((p): p is string => Boolean(p)))].sort(); const shown = sources.filter((s) => !plan || !s.plan || s.plan === plan);
  return (
    <Page cards parts>
      <Head title="Guidance" />
      <section className="pg-sheet"><div className="ss-list-toolbar">
        <Input.Search className="ss-list-search" allowClear placeholder="Search rules and guidance" aria-label="Search rules and guidance" value={text} loading={found.isFetching} onChange={(e) => { setText(e.target.value); if (!e.target.value) set({ q: null }); }} onSearch={(v) => set({ q: v.trim() })} />
        {plans.length > 0 && <Select allowClear placeholder="Health plan" aria-label="Health plan" value={plan ?? undefined} onChange={(v) => set({ plan: v ?? null })} options={plans.map((p) => ({ value: p, label: p }))} />}
      </div>
      {q.length > 2 ? (found.isPending ? <Skeleton active /> : found.error ? <LoadError error={found.error} onRetry={() => void found.refetch()} /> : found.data!.hits.length ? (
        <ol className="gd-hits">{found.data!.hits.map((h, i) => (
          <li key={`${h.source_id}-${h.page}-${i}`}>
            <div className="gd-hit-head"><Link to={h.link}>{h.title}{h.page ? `, p. ${h.page}` : ''}</Link><Tag color={LABEL_COLOR[h.label]} variant="filled">{h.label}</Tag></div>
            <Typography.Text type="secondary" className="gd-small">{h.issuer} · {h.edition}</Typography.Text>{h.caution && <Tag color="gold">{h.caution}</Tag>}
            <p><Marked text={h.text.length > 900 ? `${h.text.slice(0, 900)}…` : h.text} words={q} /></p>
          </li>))}</ol>) : <Nothing sign="search" title="No matching guidance">Try fewer or other words.</Nothing>
      ) : (
        <DataTable<Source> className="pg-rows" cards={['Issuer', 'Type']} opens={{ to: (s) => `/documents/guidance/${s.id}` }} rowKey="id" size="middle" loading={list.isPending} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing sign="file" title="No guidance documents" action={can('setup.agency') && <Link to="/admin?tab=requests&ask=missing"><Button>Ask SupportSync</Button></Link>}>The state’s and health plans’ manuals that the assistant quotes. SupportSync adds them.</Nothing> }}
          columns={[
            { title: 'Document', render: (_, s) => <span className="gd-title"><strong>{s.title}</strong>{s.caution && <Tag color="gold">{s.caution}</Tag>}</span>, sorter: (a, b) => a.title.localeCompare(b.title) }, { title: 'Type', render: (_, s) => <Tag color={LABEL_COLOR[s.label]} variant="filled">{s.label_name}</Tag>, filters: [...new Set(sources.map((s) => s.label_name!))].map((v) => ({ text: v, value: v })), onFilter: (v, s) => s.label_name === v },
            { title: 'Issuer', dataIndex: 'issuer' }, { title: 'Edition', dataIndex: 'edition' }, { title: 'Checked', render: (_, s) => (s.checked_on ? formatDate(s.checked_on) : '') }, { title: 'Pages', align: 'right', dataIndex: 'pages' },
          ]} />
      )}</section>
    </Page>
  );
}

export function GuidanceReaderPage() {
  const { id } = useParams();const [params, setParams] = useSearchParams(); const page = Math.max(1, Number(params.get('page') ?? 1) || 1); const q = useQuery({ queryKey: ['guidance', 'read', id, page], queryFn: () => act<{ source: Source; pages: Array<{ page: number; text: string }> }>('read_guidance_pages', { source_id: id, page, count: 1 }), placeholderData: keepPreviousData });
  if (q.error) return <LoadError page error={q.error} onRetry={() => void q.refetch()} />; if (!q.data) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>; const s = q.data.source; const text = q.data.pages.find((p) => p.page === page)?.text;
  const facts = [s.issuer, s.number, s.edition, s.plan && s.plan !== s.issuer ? s.plan : null, s.language, 'For all staff', s.checked_on ? `Checked ${formatDate(s.checked_on)}` : null].filter(Boolean).join(' · '); const turn = <Pagination simple current={page} pageSize={1} total={s.pages} onChange={(n) => setParams({ page: String(n) }, { replace: true })} showSizeChanger={false} />;
  return (
    <Page cards parts>
      <Head title={s.title} back={{ to: '/documents/guidance', label: 'Guidance' }} about={facts} status={s.caution && <Status tone="warn">{s.caution}</Status>} actions={s.url && <a href={`${s.url}#page=${page}`} target="_blank" rel="noreferrer noopener"><Button icon={<Icon name="export" />}>Open original</Button></a>} />
      <div className="gd-turn">{turn}</div>
      <article className="gd-page" aria-label={`Page ${page}`}>{text ? text.split('\n').map((l, i) => <p key={i}>{l}</p>) : <Typography.Text type="secondary">This page has no text. Open the original to see it.</Typography.Text>}</article>
      <div className="gd-turn">{turn}</div>
    </Page>
  );
}
