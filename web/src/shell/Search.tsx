// Search over everything: "/" or Ctrl K from any page. While typing, the best matches by record type; Enter opens the page of results, one tab per type with its own filters and sorting.
// Precedent: Salesforce global search. The words searched for never stand in the address, because they are mostly names.
import { useSize } from '../ui/size';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber } from '../lib/format';
import { AutoComplete, Button, Input, Skeleton, Tabs } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { useRecent } from '../lib/recent';
import { usePrivacy } from '../lib/privacy';
import { recordPath } from '../platform/FieldValue';
import { ObjectListPage } from '../platform/ObjectListPage';
import { RecordForm } from '../platform/RecordForm';
import { Icon } from '../ui/Icon';
import { Count, Head, Nothing, Page, Section } from '../ui/Page';

interface One { id: string; name: string; subtitle: string | null }
interface Group { object: string; label: string; total: number; results: One[] }
interface Answer { groups: Group[]; alike: Group[]; near: Group[] }
/** With names as initials on, the server cuts member names in every result, also where a referral or a task says them. */
const ask = (words: string, initials: boolean) => ({ queryKey: ['search', words, initials], queryFn: () => api<Answer>(`/api/search?q=${encodeURIComponent(words)}${initials ? '&initials=1' : ''}`), enabled: words.length >= 2, staleTime: 30_000 });
const line = (r: { name: string }, about?: string | null): ReactNode => <span className="fr-recent l-flex l-g12 l-between"><span>{r.name}</span>{about && <small>{about}</small>}</span>;
const remember = (words: string) => { if (words.trim().length > 1) void act('remember_search', { words: words.trim() }).catch(() => undefined); };

export interface FindPage { label: string; under: string; path: string; words: string }
/** Pages whose name or usual words hold everything typed: "MIF" and "member information file" both lead to Health plan files. The name counts before the other words. */
export const pagesFor = (pages: FindPage[], typed: string): FindPage[] => {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return [];
  const has = (text: string, w: string) => (w.length <= 3 ? new RegExp(`(^|[^a-z0-9])${w.replace(/[^a-z0-9]/g, '')}`).test(text) : text.includes(w));
  const hit = pages.map((p) => { const name = p.label.toLowerCase(); const rest = `${p.under} ${p.words}`.toLowerCase(); return words.every((w) => has(name, w)) ? { p, at: 0 } : words.every((w) => has(name, w) || has(rest, w)) ? { p, at: 1 } : null; }).filter((x): x is { p: FindPage; at: number } => x !== null);
  const seen = new Set<string>(); return hit.sort((a, b) => a.at - b.at).map((x) => x.p).filter((p) => !seen.has(p.path) && seen.add(p.path)).slice(0, 5);
};

/** The pages of the person signed in, kept by the search box of the shell for the results page beside it. */
const known: { pages: FindPage[] } = { pages: [] };
export function GlobalSearch({ pages = [] }: { pages?: FindPage[] }) {
  useEffect(() => { known.pages = pages; }, [pages]);
  const navigate = useNavigate(); const client = useQueryClient(); const { meta } = useMeta(); const { state, pathname } = useLocation(); const here = pathname === '/search' ? (state as { q?: string } | null)?.q ?? '' : '';
  const [text, setText] = useState(here); const [term, setTerm] = useState(''); const [open, setOpen] = useState(false); const recent = useRecent(undefined, open); const [initials] = usePrivacy(); const ref = useRef<{ focus: () => void; blur: () => void } | null>(null);
  const searches = useQuery({ queryKey: ['recent-searches'], enabled: open && !meta.support, queryFn: async () => (await act<{ searches: string[] }>('list_recent_searches', {})).searches });
  useEffect(() => { setText(here); }, [here]);
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const at = event.target as HTMLElement;
      if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(at.tagName) && !at.isContentEditable)) {
        event.preventDefault(); const phone = document.querySelector<HTMLButtonElement>('.fr-look[aria-expanded="false"]'); if (phone?.offsetParent) { phone.click(); window.setTimeout(() => ref.current?.focus(), 0); } else ref.current?.focus(); // At once, so that no letter typed right after is lost.
      }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  const { data, isFetching } = useQuery(ask(term, initials)); const typed = term.length >= 2 && text.trim() === term; const seen = (words: string) => { remember(words); void client.invalidateQueries({ queryKey: ['recent-searches'] }); };
  const phone = useSize() === 'phone'; const left = useRef(false); // The list opens itself again on Enter; it stays closed until the next letter or click.
  const all = (words: string) => { if (words.trim().length < 2) return; left.current = true; seen(words); setOpen(false); ref.current?.blur(); navigate('/search', { state: { q: words.trim() } }); };
  const groups = (list: Group[], much: number) => list.slice(0, 6).map((g) => ({ label: <span className="fr-kind">{g.label}{g.total > much && <Count n={g.total} />}</span>, options: g.results.slice(0, much).map((r) => ({ value: `${g.object}:${r.id}`, label: line(r, r.subtitle) })) }));
  const foundPages = pagesFor(pages, text.trim().length >= 2 ? text : ''); const pageGroup = foundPages.length ? [{ label: 'Pages', options: foundPages.map((p) => ({ value: `page:${p.path}`, label: line({ name: p.label }, p.under) })) }] : [];
  // Before anything is typed: what this person opened and searched for last.
  const options = text.trim().length < 2
    ? [...(recent.data?.length ? [{ label: 'Recently viewed', options: recent.data.map((r) => ({ value: `${r.object}:${r.id}`, label: line(r, r.label) })) }] : []), ...(!initials && searches.data?.length ? [{ label: 'Recent searches', options: searches.data.map((s) => ({ value: `words:${s}`, label: <span className="fr-again"><Icon name="history" />{s}</span> as ReactNode })) }] : [])]
    : !typed || !data ? pageGroup
    : [...pageGroup, ...groups(data.groups, 4), ...data.alike.map((g) => ({ label: `${g.label} with a similar name`, options: g.results.map((r) => ({ value: `${g.object}:${r.id}`, label: line(r, r.subtitle) })) })),
      ...data.near.map((g) => ({ label: `Did you mean one of these ${g.label.toLowerCase()}?`, options: g.results.map((r) => ({ value: `${g.object}:${r.id}`, label: line(r, r.subtitle) })) })), { label: null, options: [{ value: `words:${term}`, label: <span className="fr-again"><Icon name="search" />{data.groups.length || data.alike.length || data.near.length ? 'All results' : foundPages.length ? `No records match “${term}”` : `No matches for “${term}”. See options`}</span> as ReactNode }] }];
  return (
    <AutoComplete
      className="ss-global-search" value={text} options={options as never} open={open} onOpenChange={(to) => { if (!to || !left.current) setOpen(to); }} onSearch={(v) => { left.current = false; setText(v); setOpen(true); }} classNames={{ popup: { root: 'fr-found' } }} popupMatchSelectWidth={phone || 420} listHeight={phone ? Math.max(256, window.innerHeight - 120) : 256} defaultActiveFirstOption={false}
      onSelect={(value: string) => { const at = value.indexOf(':'); const object = value.slice(0, at); const rest = value.slice(at + 1); if (object === 'words') { setText(rest); all(rest); return; } if (object === 'page') { setText(''); setOpen(false); ref.current?.blur(); navigate(rest); return; } if (typed) seen(term); setText(''); setOpen(false); navigate(recordPath(object, rest)); }}
      notFoundContent={text.trim().length >= 2 && isFetching ? <Skeleton active title={false} paragraph={{ rows: 3, width: '100%' }} aria-label="Searching" /> : null}
    >
      <Input ref={ref as never} onFocus={() => { left.current = false; if (phone) setOpen(true); }} prefix={<Icon name="search" />} placeholder="Search" allowClear aria-label="Search" suffix={<kbd className="ss-kbd ss-hide-phone">/</kbd>} onKeyDown={(e) => { if (e.key === 'Enter' && !document.querySelector('.fr-found .ant-select-item-option-active')) { e.preventDefault(); e.stopPropagation(); all(text); } }} />
    </AutoComplete>
  );
}

export function SearchPage() {
  const { state } = useLocation(); const q = (state as { q?: string } | null)?.q ?? ''; const [params, setParams] = useSearchParams(); const { can, object } = useMeta(); const [create, setCreate] = useState<string | null>(null); const navigate = useNavigate();
  const [initials] = usePrivacy(); const { data, isLoading, error, refetch } = useQuery(ask(q, initials)); const groups = data?.groups ?? []; // The full list of a type shows names as they are, except the member list: with initials on, only that one is offered.
  const listed = (g: Group) => !initials || g.object === 'member'; const tab = groups.some((g) => listed(g) && g.object === params.get('type')) ? params.get('type')! : 'all';
  const rows = (g: Group) => <ul className="sh-found">{g.results.map((r) => <li key={r.id}><Link to={recordPath(g.object, r.id)}>{r.name}</Link>{r.subtitle && <span>{r.subtitle}</span>}</li>)}</ul>;
  const makes = ['member', 'referral', 'lead', 'contact', 'organization'].filter((k) => object(k) && can(`${k}.create`)); const words = q.replace(/["“”]/g, '').trim().split(/\s+/);
  const start = create === 'organization' ? { name: words.join(' ') } : create && /^\D+$/.test(q) ? { first_name: words.length > 1 ? words.slice(0, -1).join(' ') : undefined, last_name: words.at(-1) } : undefined;
  if (!q) return <Page><Head title="Search" /><Nothing title="Nothing searched for yet">Type a name, a number, a phone number or a date of birth in the search box at the top. Put words in quotes to find them together.</Nothing></Page>;
  const total = groups.reduce((n, g) => n + g.total, 0); const pages = pagesFor(known.pages, q);
  return (
    <Page className="ss-list">
      <Head title={`Results for “${q}”`} tab="Search" about={data && total > 0 ? `${formatNumber(total)} ${total === 1 ? 'record' : 'records'}` : undefined} />
      {isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : error ? <Nothing title="The search did not finish" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : (
        <>
          {groups.length > 0 && <Tabs activeKey={tab} onChange={(k) => setParams(k === 'all' ? {} : { type: k }, { replace: true, state })} items={[{ key: 'all', label: 'Top results' }, ...groups.filter(listed).map((g) => ({ key: g.object, label: <>{g.label}<Count n={g.total} /></> }))]} />}
          {tab === 'all' && pages.length > 0 && <Section title="Pages"><ul className="sh-found">{pages.map((p) => <li key={p.path}><Link to={p.path}>{p.label}</Link><span>{p.under}</span></li>)}</ul></Section>}
          {tab !== 'all' ? <ObjectListPage key={`${tab}:${q}`} object={tab} embedded words={q} noCreate /> : groups.map((g) => <Section key={g.object} title={g.label} count={g.total} extra={listed(g) && g.total > g.results.length && <Button type="link" onClick={() => setParams({ type: g.object }, { replace: true, state })}>All {formatNumber(g.total)}</Button>}>{rows(g)}</Section>)}
          {tab === 'all' && data!.alike.map((g) => <Section key={`a-${g.object}`} title={`${g.label} with a similar name`}>{rows(g)}</Section>)}
          {!groups.length && !data!.alike.length && !pages.length && <><Nothing title={`No matches for “${q}”`} action={makes.length > 0 && <span className="ls-first">{makes.map((k) => <Button key={k} onClick={() => setCreate(k)}>New {object(k)!.label.toLowerCase()}</Button>)}</span>}>{data!.near.length ? 'Check the spelling, or choose one of the names below.' : 'Check the spelling, or search by number, phone number or date of birth.'}</Nothing>{data!.near.map((g) => <Section key={`n-${g.object}`} title={`${g.label} with a name like this`}>{rows(g)}</Section>)}</>}
        </>
      )}
      {create && <RecordForm object={create} open defaults={start} onClose={() => setCreate(null)} onSaved={(saved) => navigate(recordPath(create, saved.id))} />}
    </Page>
  );
}
