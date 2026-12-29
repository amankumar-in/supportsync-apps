// Small parts that the Charges and payments place and the member's account share.
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Rows, type RowItem } from '../../ui/Cards';
import type { Figure } from '../../ui/Page';

/** What stands around the member's own account on the place: the work with the plans over it, the whole lists under it. */
export interface MoneyAround { band?: ReactNode; figures: Figure[]; open?: ReactNode; after?: ReactNode; /** The place lays out the page itself and takes the account’s cards, its actions and whether the member can owe anything. */ frame?: (account: AccountParts) => ReactNode }
export interface AccountParts { panels: ReactNode; items: Array<{ key: string; label: ReactNode; onClick: () => void }>; take: (() => void) | null; /** Why no credit may be kept (Medi-Cal), when nothing is owed. */ nothingOwed: string | null }

/** The first rows of a list, and the rest on a press. */
export function Some({ items, label: name, first = 6 }: { items: RowItem[]; label: string; first?: number }) {
  const [all, setAll] = useState(false); const more = items.length > first && !all;
  return <><Rows items={more ? items.slice(0, first) : items} label={name} />{more && <p className="mm-ways mm-after"><Button type="link" onClick={() => setAll(true)}>Show all {items.length}</Button></p>}</>;
}
