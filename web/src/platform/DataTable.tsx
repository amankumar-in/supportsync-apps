// Every table in the product. Follows Stripe's lists: a click anywhere on a row opens that row's record, and anything
// with an action of its own inside the row (checkbox, button, menu, link) keeps it.
//
//   <DataTable opens={{ to: (r) => paths.claim(r.id) }} … />      the row's record has a page
//   <DataTable opens={{ run: (r) => setOpen(r) }} … />            it opens in a panel or dialog on this screen
//   <DataTable opens={{ run, to }} … />                           a panel here, and a page for a new tab
//   <DataTable opens={null} … />                                  nothing to open: no pointer, no hover, not focusable
//
// `opens` is required so that no table is left undecided. `to` or `run` may answer null for a row that has nothing
// to open. Cmd, Ctrl or middle click opens a page in a new tab, Enter opens the focused row, and selecting text
// opens nothing. Ant's own Table is not to be imported anywhere else (eslint.config.js).
import { Grid, Table, type TableProps } from 'antd';
import type { HTMLAttributes, KeyboardEvent, MouseEvent } from 'react';
import { useNavigate } from 'react-router';

export interface RowOpens<T> {
  /** The page of the row's record. */
  to?: (record: T) => string | null | undefined;
  /** Opens the row's record on this screen. Used in place of `to` for a plain click. */
  run?: (record: T) => void;
  /** False for a row that opens nothing. */
  when?: (record: T) => boolean;
}
export type DataTableProps<T> = TableProps<T> & { opens: RowOpens<T> | null };

/** Things inside a row that act for themselves. A click on one of these is never a click on the row. */
const OWN_ACTION = 'a, button, input, textarea, select, label, summary, [role="button"], [role="checkbox"], [role="switch"], [role="combobox"], [role="menuitem"], [role="tab"], [contenteditable="true"], .ant-select, .ant-picker, .ant-dropdown-trigger, .ant-table-selection-column, .ant-table-row-expand-icon-cell, [data-own-action]';

function actsForItself(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as Element;
  // A menu or dialog opened from a cell is drawn elsewhere on the page, yet its clicks still arrive here.
  if (!event.currentTarget.contains(target)) return true;
  const own = target.closest(OWN_ACTION);
  return Boolean(own && own !== event.currentTarget && event.currentTarget.contains(own));
}
const selectingText = (row: HTMLElement): boolean => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim() && selection.anchorNode && row.contains(selection.anchorNode));
};

/** The row behavior on its own, for the few lists that are not drawn as a table. */
export function useRowOpens<T>() {
  const navigate = useNavigate();
  return (record: T, opens: RowOpens<T> | null | undefined): HTMLAttributes<HTMLElement> => {
    if (!opens || opens.when?.(record) === false) return {};
    const page = opens.to?.(record) ?? null;
    if (!page && !opens.run) return {};
    const newTab = () => { if (page) window.open(page, '_blank', 'noopener'); };
    return {
      className: 'ss-opens',
      tabIndex: 0,
      onClick: (event) => {
        if (event.defaultPrevented || actsForItself(event as MouseEvent<HTMLElement>) || selectingText(event.currentTarget)) return;
        if (event.metaKey || event.ctrlKey) { if (page) newTab(); return; }
        if (event.shiftKey || event.altKey) return;
        if (opens.run) opens.run(record); else if (page) navigate(page);
      },
      // The middle button scrolls the page unless it is stopped as it goes down.
      onMouseDown: (event) => { if (event.button === 1 && page && !actsForItself(event as MouseEvent<HTMLElement>)) event.preventDefault(); },
      onAuxClick: (event) => { if (event.button === 1 && page && !actsForItself(event as MouseEvent<HTMLElement>)) { event.preventDefault(); newTab(); } },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        // Only the row itself: Enter on a button or link inside it is theirs.
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
        event.preventDefault();
        if ((event.metaKey || event.ctrlKey) && page) newTab(); else if (opens.run) opens.run(record); else if (page) navigate(page);
      },
    };
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound Ant's own Table uses
export function DataTable<T = any>({ opens, onRow, ...props }: DataTableProps<T>) {
  const rowOpens = useRowOpens<T>(); const wide = Boolean(Grid.useBreakpoint().md);
  // A table that scrolls sideways keeps its first column, the name of the row, in view. On a phone it would take half the screen.
  const [first, ...rest] = props.columns ?? []; const pin = wide && props.scroll?.x && first && rest.length > 3 && !props.columns!.some((c) => c.fixed);
  return (
    <Table<T>
      {...props}
      columns={pin ? [{ ...first, fixed: 'left' }, ...rest] : props.columns}
      onRow={(record, index) => {
        const own = onRow?.(record, index) ?? {};
        const open = rowOpens(record, opens);
        return { ...own, ...open, className: [own.className, open.className].filter(Boolean).join(' ') || undefined };
      }}
    />
  );
}

DataTable.Summary = Table.Summary;
DataTable.SELECTION_ALL = Table.SELECTION_ALL;
DataTable.SELECTION_NONE = Table.SELECTION_NONE;
DataTable.EXPAND_COLUMN = Table.EXPAND_COLUMN;
DataTable.SELECTION_COLUMN = Table.SELECTION_COLUMN;
