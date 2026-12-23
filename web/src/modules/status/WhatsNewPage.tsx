// What changed in the product, for the modules this agency has. Precedents: Linear's changelog and Intercom's news.
import { useQuery } from '@tanstack/react-query';
import { Card, Empty, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { act } from '../cards/data';
import { Loadable } from '../clinical/shared';

interface Data { notes: Array<{ id: string; title: string; text: string; path: string | null; published_at: string; modules: string[]; fresh: boolean }>; unread: number }
export function WhatsNewPage() {
  const query = useQuery({ queryKey: ['release-notes'], queryFn: () => act<Data>('list_release_notes', {}), staleTime: Infinity, gcTime: 0 }); const unread = query.data?.unread ?? 0; const [fresh, setFresh] = useState<string[] | null>(null);
  // What was new when the page opened stays marked, also after the visit is recorded and every panel reloads.
  if (query.data && fresh === null) setFresh(query.data.notes.filter((n) => n.fresh).map((n) => n.id));
  useEffect(() => { if (!unread) return undefined; const t = setTimeout(() => void api('/api/release-notes/seen', { json: {} }), 1500); return () => clearTimeout(t); }, [unread]);
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">What’s new</Typography.Title></header>
      <Loadable query={query}>{(d) => (d.notes.length ? <>{d.notes.map((n) => <Card key={n.id} size="small" className="ss-gap-bottom" title={<Space>{n.title}{fresh?.includes(n.id) && <Tag color="blue">New</Tag>}</Space>}>{n.text.split(/\n+/).map((p) => <Typography.Paragraph key={p}>{p}</Typography.Paragraph>)}<Space wrap>{n.modules.map((m) => <Tag key={m}>{m}</Tag>)}{n.path && <Link to={n.path}>Open</Link>}<Typography.Text type="secondary">{formatDate(n.published_at)}</Typography.Text></Space></Card>)}</> : <Empty description="No news yet" />)}</Loadable>
    </div>
  );
}
