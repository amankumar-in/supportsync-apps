// What changed in the product, for the modules this agency has. Precedents: Linear's changelog and Intercom's news.
import { useQuery } from '@tanstack/react-query';
import { Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { AllAnnouncements, useAnnouncements } from '../../shell/Announcements';
import { act } from '../cards/data';
import { Loadable } from '../clinical/shared';
import { Head, Nothing, Page, Section, Status as Tag } from '../../ui/Page';

interface Data { notes: Array<{ id: string; title: string; text: string; path: string | null; published_at: string; modules: string[]; fresh: boolean }>; unread: number }
export function WhatsNewPage() {
  const said = useAnnouncements().data?.announcements.length ?? 0;
  const query = useQuery({ queryKey: ['release-notes'], queryFn: () => act<Data>('list_release_notes', {}), staleTime: Infinity, gcTime: 0 }); const unread = query.data?.unread ?? 0; const [fresh, setFresh] = useState<string[] | null>(null);
  // What was new when the page opened stays marked, also after the visit is recorded and every panel reloads.
  if (query.data && fresh === null) setFresh(query.data.notes.filter((n) => n.fresh).map((n) => n.id));
  useEffect(() => { if (!unread) return undefined; const t = setTimeout(() => void api('/api/release-notes/seen', { json: {} }), 1500); return () => clearTimeout(t); }, [unread]);
  return (
    <Page cards parts className="is-setup">
      <Head title="What’s new" />
      <AllAnnouncements />
      <Loadable query={query}>{(d) => (d.notes.length ? <>{d.notes.map((n) => <Section key={n.id} title={<Space>{n.title}{fresh?.includes(n.id) && <Tag tone="info">New</Tag>}</Space>}>{n.text.split(/\n+/).map((p) => <Typography.Paragraph key={p}>{p}</Typography.Paragraph>)}<Space wrap>{n.modules.map((m) => <Tag tone="none" key={m}>{m}</Tag>)}{n.path && <Link to={n.path}>Open</Link>}<Typography.Text type="secondary">{formatDate(n.published_at)}</Typography.Text></Space></Section>)}</> : !said && <Nothing sign="bell" title="No news yet">Product updates appear here.</Nothing>)}</Loadable>
    </Page>
  );
}
