// Prescriptions: one page for prescribing. The queue, who may prescribe controlled substances and the controlled substance reports were pages of their own
// until 2026-12-26; they are views of one page under one head (`platform/Views.tsx`).
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { PartsFrame } from '../../platform/PartsFrame';
import { useViews, viewPath, type ViewDef } from '../../platform/Views';

export type RxView = 'queue' | 'access' | 'reports';
const CONTROLLED = ['rx.manage', 'rx.prescribe'];
export const RX_VIEWS: Array<ViewDef<RxView>> = [{ key: 'queue', label: 'Prescriptions' }, { key: 'access', label: 'Controlled substance access', may: CONTROLLED }, { key: 'reports', label: 'Controlled substance reports', may: CONTROLLED }];
export const rxView = (view: RxView, query = '') => viewPath('/prescriptions', 'queue', view, query);
export const useRxView = () => useViews(RX_VIEWS);
export function RxFrame(props: { about?: ReactNode; actions?: ReactNode; between?: ReactNode; notice?: ReactNode; children: ReactNode }) { return <PartsFrame title="Prescriptions" views={RX_VIEWS} {...props} />; }
/** The old address of a page that is a view now, with what it was asked for. */
export function ToRx({ view }: { view: RxView }) { const { search } = useLocation(); return <Navigate replace to={rxView(view, search.slice(1))} />; }
