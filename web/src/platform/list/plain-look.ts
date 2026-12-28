// The look of every record list that brings none of its own: the title, its states as pills with counts, and one white card with the search, the word Filter and the rows.
// Precedents, looked at on Mobbin: Mercury's transactions (https://mobbin.com/screens/5ffa41d6-621d-409d-b2fc-34914afe0458), Twenty's companies
// (https://mobbin.com/screens/a2dcb0ea-314f-4cee-94e6-fd608dde0d60) and Stripe's invoices (https://mobbin.com/screens/90ed1ed3-2dff-43c5-90fd-4df445f5a64b): the views over the list, one line that searches and filters, quiet rows.
import { useMeta } from '../../lib/meta';
import { itemsOf, type ObjectDef } from '../../lib/types';
import { listViewsFor, type ListLook, type LookPick, type LookView } from '../../modules/registry';

/** The view of one state is named by it: `state:draft`. */
export const STATE_VIEW = 'state:';
/** The field that says how a record stands, when its values part the list into a few that a person can name. */
export const stateFieldOf = (def: ObjectDef): string | undefined => { const key = def.stageField ?? (def.fields.some((f) => f.key === 'status') ? 'status' : undefined); return def.fields.some((f) => f.key === key && f.type === 'picklist' && !f.sensitive) ? key : undefined; };
/** As many states as stand beside "All"; the others are behind "More views". */
const IN_FRONT = 4;
/** The states that hold something, in the order of the drop-down, stand as pills. A list that has none yet keeps "Mine". */
export const withStates = (look: ListLook, views: Array<{ id: string; name: string }>, countOf: (id: string) => number | undefined): ListLook => {
  const held = views.filter((v) => v.id.startsWith(STATE_VIEW) && countOf(v.id)).slice(0, IN_FRONT); return { ...look, chips: [...look.chips, ...(held.length ? held.map((v) => ({ view: v.id, label: v.name })) : [{ view: 'mine', label: 'Mine' }])] };
};
/** Members and cases are named in the row itself, so their columns say nothing new. */
const SAID = ['number', 'member_id', 'episode_id', 'version'];
const looks = new Map<string, ListLook>();

export function plainLook(def: ObjectDef): ListLook {
  const known = looks.get(def.key); if (known) return known;
  const byMember = def.fields.some((f) => f.key === 'member_id') && (!def.nameField || def.nameField === 'number' || def.nameField === 'member_id'); const field = stateFieldOf(def); const items = itemsOf(def); const own = listViewsFor(def.key);
  const useStates = (): LookView[] => {
    const { picklist } = useMeta(); const list = def.fields.find((f) => f.key === field)?.picklist; const options = list ? (picklist(list)?.options ?? []).filter((o) => !o.hidden) : [];
    return options.map((o) => ({ id: `${STATE_VIEW}${o.value}`, name: o.label, config: { filters: [{ field: field!, op: 'in', value: [o.value] }] } }));
  };
  const look: ListLook = {
    plain: true, search: `Search ${items}`, useViews: useStates, usePicks: (): LookPick[] => [], own: [], useOwn: () => ({}), under: () => null,
    chips: [{ view: 'all', label: 'All' }, ...own.slice(0, 2).map((v) => ({ view: v.id, label: v.name, late: v.id === 'overdue' || v.id === 'late' }))],
    columns: () => (byMember ? ['member_id', ...def.listColumns.filter((k) => !SAID.includes(k))] : def.listColumns),
    ...(byMember ? { who: (r) => ({ name: String(r._listed?.member_id ?? r._labels?.member_id ?? r._name ?? def.label), note: r.number ? String(r.number) : undefined }) } : {}),
  };
  looks.set(def.key, look); return look;
}
