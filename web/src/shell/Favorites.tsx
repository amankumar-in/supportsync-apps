// Favorites: a star beside the title of a record, a list, a report or a page, and the starred ones in the menu. Precedent: Salesforce Favorites, Asana's starred projects.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Tooltip } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { act } from '../lib/act';
import { useMeta } from '../lib/meta';
import type { Meta } from '../lib/types';
import { recordPath } from '../platform/FieldValue';
import { atView, type NavView } from './nav';
import { Icon, type IconName } from '../ui/Icon';

interface Favorite { id: string; object?: string; record_id?: string; path?: string; name: string; kind: string }
type Target = { object: string; id: string } | { path: string; /** The address this list had while it was a page of its own: a star set then still counts. */ was?: string; label?: string };
export const useFavorites = () => { const support = Boolean(useMeta().meta.support); return useQuery({ queryKey: ['favorites'], queryFn: async () => (await act<{ favorites: Favorite[] }>('list_favorites', {})).favorites, staleTime: 60_000, enabled: !support }); };
export const pathOf = (f: Favorite) => (f.object && f.record_id ? recordPath(f.object, f.record_id) : f.path!);
const same = (f: Favorite, t: Target) => ('path' in t ? f.path === t.path || (Boolean(t.was) && f.path === t.was) : f.object === t.object && f.record_id === t.id);

const ID = '[0-9a-f]{8}-[0-9a-f-]{27}';
/** What the page at this address is, as a favorite. A page that is neither a record nor a place of its own has none. */
function targetOf(pathname: string, search: string, meta: Meta, pages: Set<string>, views: NavView[]): Target | null {
  // A list inside a page is a favorite of its own, under its own name.
  const inside = views.filter((v) => atView(v, pathname, search)).sort((a, b) => b.to.length - a.to.length)[0]; if (inside) return { path: inside.to, was: inside.was, label: inside.label };
  // The calendar's address names its view and day; the favorite is the calendar.
  if (/^\/calendar\/[a-z_-]+\/\d{4}-\d{2}-\d{2}$/.test(pathname) && pages.has('/calendar')) return { path: '/calendar' };
  const one = new RegExp(`^(.*)/(${ID})$`).exec(pathname);
  if (one) {
    const [, before, id] = one; const own = /^\/o\/([a-z_]+)$/.exec(before!)?.[1] ?? meta.objects.find((o) => o.route === before && recordPath(o.key, id!) === pathname)?.key;
    if (own) return { object: own, id: id! }; return before === '/reports' || before === '/dashboards' ? { path: pathname } : null;
  }
  const view = new URLSearchParams(search).get('view'); const list = /^\/o\/[a-z_]+$/.test(pathname);
  if (list || pages.has(pathname) || /^\/reports\/[\w-]+$/.test(pathname)) return { path: list && view ? `${pathname}?view=${view}` : pathname };
  return null;
}

/** The star of the page on screen. `pages` are the addresses of the menu. */
export function Star({ title, pages, views = [] }: { title: string; pages: Set<string>; views?: NavView[] }) {
  const { pathname, search } = useLocation(); const { meta } = useMeta(); const client = useQueryClient(); const { message } = App.useApp(); const { data } = useFavorites(); const [busy, setBusy] = useState(false);
  const target = useMemo(() => targetOf(pathname, search, meta, pages, views), [pathname, search, meta, pages, views]); if (!target || !data || pathname === '/') return null;
  const was = data.some((f) => same(f, target)); const on = busy !== was; // The star turns as it is pressed, and back when that fails.
  const flip = async () => {
    setBusy(true);
    try { if ('path' in target) { const kept = data.find((f) => same(f, target)); await act(was ? 'remove_favorite' : 'add_favorite', was ? { path: kept?.path ?? target.path } : { path: target.path, label: target.label ?? title }); } else await act(was ? 'remove_favorite' : 'add_favorite', target); await client.invalidateQueries({ queryKey: ['favorites'] }); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not change your favorites.'); } finally { setBusy(false); }
  };
  const label = on ? 'Remove from favorites' : 'Add to favorites';
  return <Tooltip title={label}><Button type="text" size="small" className={`pg-star${on ? ' is-on' : ''}`} icon={<Icon name="star" on={on} />} aria-label={label} aria-pressed={on} disabled={busy} onClick={() => void flip()} /></Tooltip>;
}

/** The star of one page in the list of all pages (the menu's More): pressed, the page stands in the menu under Favorites. After Bonsai's pin. */
export function PageStar({ path, label }: { path: string; label: string }) {
  const client = useQueryClient(); const { message } = App.useApp(); const { data } = useFavorites(); const [busy, setBusy] = useState(false);
  if (!data) return null;
  const kept = data.find((f) => f.path === path); const on = busy !== Boolean(kept);
  const flip = async () => {
    setBusy(true);
    try { await act(kept ? 'remove_favorite' : 'add_favorite', kept ? { path } : { path, label }); await client.invalidateQueries({ queryKey: ['favorites'] }); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not change your favorites.'); } finally { setBusy(false); }
  };
  const words = on ? `Remove ${label} from favorites` : `Add ${label} to favorites`;
  return <button type="button" className={`fr-pin${on ? ' is-on' : ''}`} title={on ? 'Remove from favorites' : 'Add to favorites'} aria-label={words} aria-pressed={on} disabled={busy} onClick={() => void flip()}><Icon name="star" on={on} size={16} /></button>;
}

const FEW = 6;
/** `icon` gives the icon of the place a favorite belongs to, so that it reads as a line of the menu. */
export function FavoriteLinks({ onGo, icon }: { onGo?: () => void; icon?: (to: string) => IconName | undefined }): ReactNode {
  const { data = [] } = useFavorites(); const { pathname, search } = useLocation(); const [all, setAll] = useState(false); if (!data.length) return null;
  return (
    <section className="fr-stars" aria-label="Favorites">
      <h2>Favorites</h2>
      <ul>
        {(all ? data : data.slice(0, FEW)).map((f) => { const to = pathOf(f); return <li key={f.id}><Link to={to} className={`fr-area${to === pathname + search || to === pathname ? ' is-here' : ''}`} title={`${f.name}, ${f.kind.toLowerCase()}`} aria-current={to === pathname + search || to === pathname ? 'page' : undefined} onClick={onGo}><Icon name={icon?.(to) ?? 'star'} size={20} /><span>{f.name}</span></Link></li>; })}
        {data.length > FEW && <li><button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Less' : `${data.length - FEW} more`}<Icon name={all ? 'up' : 'down'} size={12} /></button></li>}
      </ul>
    </section>
  );
}
