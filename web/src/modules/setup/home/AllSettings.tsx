// Every page of Admin, and a search that also finds a single setting by the words on its screen. The words come from the screens themselves (settings-index.json, written by api/scripts/assistant-guide.mjs).
import { count } from '../../../lib/format';
import { Input } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { w } from '../../../lib/own-words';
import { buildAdmin } from '../../../shell/nav';
import { Rows } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Nothing, Section } from '../../../ui/Page';
import INDEX from './settings-index.json';

const words = INDEX as Record<string, string[]>;
/** Pages whose words hold every word typed, with the settings that match. */
export function findSettings(find: string, pages: Array<{ path: string; label: string; group: string; keywords?: string }>) {
  const asked = find.toLowerCase().split(/\s+/).filter(Boolean); const has = (text: string) => { const t = text.toLowerCase(); return asked.every((a) => t.includes(a)); };
  return pages.map((p) => ({ ...p, page: has(`${p.label} ${p.group} ${p.keywords ?? ''}`), settings: (words[p.path] ?? []).map(w).filter(has) })).filter((p) => p.page || p.settings.length)
    .sort((a, b) => Number(has(b.label)) - Number(has(a.label)) || Number(b.settings.length > 0) - Number(a.settings.length > 0));
}
export function AllSettings() {
  const { meta, can } = useMeta(); const [find, setFind] = useState(''); const groups = useMemo(() => buildAdmin(meta.objects, can, meta.off), [meta.objects, meta.off, can]); const pages = groups.flatMap((g) => g.pages.map((p) => ({ ...p, group: g.label }))); const typed = find.trim(); const found = typed ? findSettings(typed, pages) : [];
  return <>
    <Input allowClear autoFocus size="large" className="ss-list-search ss-gap-bottom" prefix={<Icon name="search" />} placeholder="Find a setting by any word on its page" aria-label="Search settings" value={find} onChange={(e) => setFind(e.target.value)} />
    {typed ? <>
      <p className="ss-sr-only" role="status">{found.length ? `${count(found.length, 'page')} found` : 'No settings found'}</p>
      {found.length ? <Section title={count(found.length, 'page')}><Rows label="Settings found" items={found.map((p) => ({ key: p.path, title: p.label, to: p.path, end: p.group, note: p.settings.length > 0 && <>{p.settings.slice(0, 6).join(', ')}{p.settings.length > 6 && ` and ${p.settings.length - 6} more`}</> }))} /></Section>
        : <Nothing title={`No settings match “${typed}”`}><Link to="/admin?tab=requests&ask=missing">Ask SupportSync</Link></Nothing>}
    </> : <div className="st-areas">{groups.map((g) => <Section key={g.key} title={g.label}><Rows label={g.label} items={g.pages.map((p) => ({ key: p.key, title: p.label, to: p.path }))} /></Section>)}</div>}
  </>;
}
