// Saving the rows of a table on the screen as a file. It needs the export permission, like every other file, and stands in the audit trail with the number of rows.
import { saveCsv } from '../lib/csv';
import { useMeta } from '../lib/meta';
import { act } from '../modules/cards/data';

export type SaveRows = (name: string, columns: string[], rows: unknown[][]) => void;
/** Null for a person who may not export: the screen then shows no button. */
export function useSaveRows(): SaveRows | null {
  const { can } = useMeta(); if (!can('data.export')) return null;
  return (name, columns, rows) => { saveCsv(name.replace(/\.csv$/, ''), columns, rows); void act('record_table_export', { table: name.replace(/\.csv$/, ''), rows: rows.length }).catch(() => undefined); };
}
