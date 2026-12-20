import type { ColumnsType } from 'antd/es/table';

/** Adds what the phone card layout needs (see "Phones: each row of a list becomes a card" in app.css): each cell carries its
 *  column name, the first column is the card's heading and an untitled last column holds the row's buttons.
 *  Wrap the table in an element with class ss-list. */
export function phoneCells<T>(columns: ColumnsType<T>): ColumnsType<T> {
  return columns.map((col, index) => {
    const title = typeof col.title === 'string' ? col.title : undefined;
    const actions = !title && index === columns.length - 1;
    const className = index === 0 ? 'ss-cell-primary' : actions ? 'ss-cell-actions' : undefined;
    const previous = col.onCell;
    return {
      ...col,
      onCell: (record: T, rowIndex?: number) => ({ ...(previous?.(record, rowIndex) ?? {}), ...(title ? { 'data-label': title } : {}), ...(className ? { className } : {}) }) as React.TdHTMLAttributes<HTMLTableCellElement>,
    };
  });
}
