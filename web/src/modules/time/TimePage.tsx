// Staff › Time. Time cards when the agency uses the clock, staff time by funding source, the team's cards to approve, reports and payroll files, time off, and mileage and expenses.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { PartsFrame } from '../../platform/PartsFrame';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { StaffPageFrame } from '../workforce/people/shared';
import { PayrollFiles, Reports } from './Reports';
import { StaffTime } from './StaffTime';
import { Team } from './Team';
import { TimeCard } from './TimeCard';
import { Expenses } from './Expenses';
import { TimeOff } from '../workforce/people/TimeOff';
import type { ExpensesView, WeekView } from './types';
import '../../styles/time.css';
import '../../styles/compliance.css';

export function TimePage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const used = can('feature.time_clock'); const manage = can('time.manage'); const time = can('staff_time.view');
  const me = useQuery({ queryKey: ['time', 'week', null], queryFn: () => api<WeekView>('/api/time/staff-time'), enabled: time }); const approver = manage || me.data?.approver === true; const period = params.get('period'); const user = params.get('user');
  const own = useQuery({ queryKey: ['time', 'expenses'], queryFn: () => api<ExpensesView>('/api/time/expenses'), enabled: can('feature.expenses') && params.get('tab') === 'expenses' });
  const off = useQuery({ queryKey: ['workforce', 'time-off'], queryFn: () => api<{ mine: unknown[] }>('/api/workforce/time-off'), enabled: params.get('tab') === 'time-off' });
  const press = (word: string) => setParams((now) => { const next = new URLSearchParams(now); next.set(word, '1'); return next; }, { replace: true });
  const go = (next: Record<string, string>) => setParams(next); // The time clock is for the people the agency chose: nobody else sees a card of their own.
  const clock = time && used && me.data?.clock === true;
  const items = [
    ...(clock ? [{ key: 'card', label: 'My time card', children: <TimeCard period={period} onPeriod={(d) => go({ period: d })} /> }] : []),
    ...(time ? [{ key: 'staff-time', label: 'Staff time', children: <StaffTime week={params.get('week')} onWeek={(d) => go({ tab: 'staff-time', week: d })} /> }] : []),
    ...(time && used && approver ? [{ key: 'team', label: 'Team', children: user ? <TimeCard key={user} userId={user} period={period} onPeriod={(d) => go({ tab: 'team', user, period: d })} onBack={() => go({ tab: 'team', ...(period ? { period } : {}) })} /> : <Team period={period} onPeriod={(d) => go({ tab: 'team', period: d })} onOpen={(u, d) => go({ tab: 'team', user: u, period: d })} /> }] : []),
    ...(time && approver ? [{ key: 'reports', label: 'Reports', children: <Reports clock={used} /> }] : []),
    ...(time && used && manage ? [{ key: 'payroll', label: 'Payroll files', children: <PayrollFiles period={period} onPeriod={(d) => go({ tab: 'payroll', period: d })} /> }] : []),
    // Time off is everybody's; expenses where the agency uses them. Both were pages of their own.
    { key: 'time-off', label: 'Time off', children: <TimeOff /> },
    ...(can('feature.expenses') ? [{ key: 'expenses', label: 'Expenses', children: <Expenses /> }] : []),
  ];
  const first = items[0]!.key; const tab = params.get('tab') ?? first;
  if (time && me.isLoading) return <StaffPageFrame title="Time"><Skeleton active /></StaffPageFrame>;
  const shown = items.some((i) => i.key === tab) ? tab : first;
  return <PartsFrame className="wf-page" title="Time" named by="tab" views={items.map((i) => ({ key: i.key, label: i.label }))}
    // Expenses and time off bring their own sheet, so that their states are its head.
    bare={shown === 'expenses' || shown === 'time-off'} actions={
    // A list with nothing in it carries its own button: never the same one twice.
    shown === 'expenses' && !((params.get('state') ?? 'mine') === 'mine' && own.data?.mine.length === 0) ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => press('new')}>New expense</Button>
      : shown === 'time-off' && !((params.get('state') ?? 'mine') === 'mine' && off.data?.mine.length === 0) ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => press('ask')}>Request time off</Button> : undefined}>{items.find((i) => i.key === shown)!.children}</PartsFrame>;
}
