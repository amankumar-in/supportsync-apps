// The pieces of a record list that stands as a page of cards (`registerListLook` in modules/registry.tsx): its views as chips with counts, the few filters people ask for first, and what narrows it now.
// Precedents, looked at on Mobbin: Attio's and HubSpot's lists of people (views with counts over one search), Linear's filters as words that can be taken off.
import { Button, Dropdown, Select } from 'antd';
import type { ReactNode } from 'react';
import { formatNumber } from '../../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../../lib/meta';
import type { FieldDef, Filter, FilterSet, ObjectDef, SavedView } from '../../lib/types';
import type { ListLook, LookPick } from '../../modules/registry';
import { Chips, type ChipItem } from '../../ui/Cards';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';

/** Hooks of a list without a look. */
export const noViews = () => []; export const noPicks = () => []; export const noFind = () => undefined; export const noOwn = () => ({});
export interface AnyView extends SavedView { standard: boolean; always?: FilterSet[] | null; retry?: () => void }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The filters a person set beside those of the view they stand in. */
export const besides = (filters: Filter[], view: AnyView): Filter[] => filters.filter((f) => !(view.config.filters ?? []).some((v) => same(v, f)));

/** At most this many saved views stand beside the usual ones; the others are behind "More views". */
const SAVED = 3;
/** The views in the order in which they stand: the usual ones, a few saved ones, the one that is open, and then the others. */
export function frontViews(look: ListLook, views: AnyView[], now: string) {
  const at = (id: string) => views.findIndex((v) => v.id === id); const usual = look.chips.filter((c) => at(c.view) >= 0); const saved = views.filter((v) => !v.standard && !usual.some((c) => c.view === v.id));
  const front = [...usual.map((c) => ({ id: c.view, label: c.label, late: c.late, count: at(c.view) })), ...saved.slice(0, SAVED).map((v) => ({ id: v.id, label: v.name, late: false, count: at(v.id) }))];
  const other = views.find((v) => v.id === now && !front.some((f) => f.id === now)); if (other) front.push({ id: other.id, label: other.name, late: false, count: at(other.id) });
  return { front, rest: views.filter((v) => !front.some((f) => f.id === v.id)).map((v) => ({ id: v.id, label: v.name, late: false, count: at(v.id) })) };
}
export function LookChips({ look, views, counts, now, onPick, onKeep, end }: { look: ListLook; views: AnyView[]; counts: Array<number | undefined>; now: string; onPick: (id: string) => void; /** Saves the list as it stands as a view. */ onKeep?: () => void; /** Save, while something was changed. */ end?: ReactNode }) {
  const { front, rest } = frontViews(look, views, now); const line = (name: string, n?: number) => <span className="ls-view-line"><span>{name}</span>{n !== undefined && <small>{formatNumber(n)}</small>}</span>;
  const items: ChipItem[] = front.map((f) => ({ key: f.id, label: f.label, count: counts[f.count], late: f.late, on: f.id === now, onPick: () => onPick(f.id) }));
  return (
    <Chips label="Views" items={items} end={<>
      {(rest.length > 0 || onKeep) && <Dropdown trigger={['click']} menu={{ onClick: ({ key }) => (key === '__keep' ? onKeep?.() : onPick(key)), items: [...rest.map((v) => ({ key: v.id, label: line(v.label, counts[v.count]) })), ...(onKeep ? [...(rest.length ? [{ type: 'divider' as const }] : []), { key: '__keep', icon: <Icon name="save" />, label: 'Save this list as a view' }] : [])] }}><Button type="text" className="lk-more">More views<Icon name="down" size={12} /></Button></Dropdown>}
      {end}
    </>} />
  );
}

/** The filters people ask for first, on top of the filter panel: a name and a short choice on each line (after Bonsai's and Mailchimp's filters, looked at on Mobbin). */
export function LookPicks({ picks, filters, onChange, first, last, plain }: { /** On a phone: the choice is a word at the end of its line, without a box. */ plain?: boolean; picks: LookPick[]; filters: Filter[]; onChange: (filters: Filter[]) => void; /** What one row of the list stands for. */ first?: ReactNode; /** How the list is laid out, on a phone. */ last?: ReactNode }) {
  return (
    <div className="fl-picks">
      {first && <div><span>Show</span>{first}</div>}
      {picks.map((p) => {
        const now = filters.find((f) => f.field === p.field && f.op === p.op); const value = now?.value === undefined ? [] : [now.value].flat().map(String);
        const set = (v: string[]) => { const others = filters.filter((f) => f !== now); onChange(v.length ? [...others, { field: p.field, op: p.op, value: p.op === 'in' ? v : v[0] }] : others); };
        return <div key={p.field}><span>{p.label}</span><Select variant={plain ? 'borderless' : undefined} mode={p.many ? 'multiple' : undefined} value={p.many ? value : value[0]} placeholder="Any" aria-label={p.label} allowClear showSearch={searchBox(p.options.length)} maxTagCount={0} maxTagPlaceholder={(o) => (o.length === 1 ? o[0]!.label : `${o.length} chosen`)} popupMatchSelectWidth={false} options={p.options} onChange={(v: string | string[] | undefined) => set(v === undefined || v === null ? [] : [v].flat())} /></div>;
      })}
      {last && <div><span>Layout</span>{last}</div>}
    </div>
  );
}

/** What else narrows the list, each a word that can be taken off. */
export function LookFilters({ def, filters, onOff }: { def: ObjectDef; filters: Filter[]; onOff: (filter: Filter) => void }) {
  const { meta, option } = useMeta(); const field = (key: string): FieldDef | undefined => def.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key];
  const said = (f: Filter) => {
    const d = field(f.field); if (!d) return null; const words = f.value === undefined ? [] : [f.value].flat().map((x) => (d.type === 'picklist' ? option(d.picklist, String(x))?.label ?? String(x) : d.type === 'user' ? (x === 'me' ? 'Me' : x === 'my_team' ? 'My team' : meta.people.find((p) => p.id === x)?.name ?? null) : d.type === 'boolean' ? (String(x) === 'true' ? 'Yes' : 'No') : d.type === 'text' ? String(x) : null));
    return words.length && words.every(Boolean) && ['in', 'eq', 'contains'].includes(f.op) ? `${d.label}: ${words.join(', ')}` : d.label;
  };
  return <>{filters.map((f, i) => { const words = said(f); return words && <span key={`${f.field}${i}`} className="ls-chip">{words}<Button type="text" size="small" icon={<Icon name="close" size={12} />} aria-label={`Remove filter ${words}`} onClick={() => onOff(f)} /></span>; })}</>;
}

