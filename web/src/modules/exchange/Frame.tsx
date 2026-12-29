// Health plan files: the files and their setup are one page with two views under one head (`platform/Views.tsx`). File setup was a page of its own until 2026-12-26.
import type { ReactNode } from 'react';
import { useViews, type ViewDef } from '../../platform/Views';
import { BillFrame } from '../billing/PaymentsFrame';

export type ExchangeView = 'files' | 'setup';
export const EXCHANGE_VIEWS: Array<ViewDef<ExchangeView>> = [{ key: 'files', label: 'Files', may: 'exchange_file.view' }, { key: 'setup', label: 'File setup', may: 'exchange_file.view' }];
export const useExchangeView = () => useViews(EXCHANGE_VIEWS);
export function ExchangeFrame(props: { bare?: boolean; notice?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <BillFrame title="Health plan files" views={EXCHANGE_VIEWS} {...props} />; }
