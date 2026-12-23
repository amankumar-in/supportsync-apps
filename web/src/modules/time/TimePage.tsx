// Staff › Time. Time cards when the agency uses the clock, staff time by funding source, the team's cards to approve, reports and payroll files.
import { useQuery } from '@tanstack/react-query';
import { Skeleton, Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { StaffPageFrame } from '../workforce/people/shared';
import { PayrollFiles, Reports } from './Reports';
import { StaffTime } from './StaffTime';
import { Team } from './Team';
import { TimeCard } from './TimeCard';
import type { WeekView } from './types';
import '../../styles/time.css';
import '../../styles/compliance.css';

export function TimePage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const used = can('feature.time_clock'); const manage = can('time.manage');
  const me = useQuery({ queryKey: ['time', 'week', null], queryFn: () => api<WeekView>('/api/time/staff-time') }); const approver = manage || me.data?.approver === true; const period = params.get('period'); const user = params.get('user');
  const go = (next: Record<string, string>) => setParams(next); // The time clock is for the people the agency chose: nobody else sees a card of their own.
  const clock = used && me.data?.clock === true; const first = clock ? 'card' : 'staff-time'; const tab = params.get('tab') ?? first;
  const items = [
    ...(clock ? [{ key: 'card', label: 'My time card', children: <TimeCard period={period} onPeriod={(d) => go({ period: d })} /> }] : []),
    { key: 'staff-time', label: 'Staff time', children: <StaffTime week={params.get('week')} onWeek={(d) => go({ tab: 'staff-time', week: d })} /> },
    ...(used && approver ? [{ key: 'team', label: 'Team', children: user ? <TimeCard key={user} userId={user} period={period} onPeriod={(d) => go({ tab: 'team', user, period: d })} onBack={() => go({ tab: 'team', ...(period ? { period } : {}) })} /> : <Team period={period} onPeriod={(d) => go({ tab: 'team', period: d })} onOpen={(u, d) => go({ tab: 'team', user: u, period: d })} /> }] : []),
    ...(approver ? [{ key: 'reports', label: 'Reports', children: <Reports clock={used} /> }] : []),
    ...(used && manage ? [{ key: 'payroll', label: 'Payroll files', children: <PayrollFiles period={period} onPeriod={(d) => go({ tab: 'payroll', period: d })} /> }] : []),
  ];
  if (me.isLoading) return <StaffPageFrame title="Time"><Skeleton active /></StaffPageFrame>;
  return <StaffPageFrame title="Time"><Tabs destroyOnHidden activeKey={items.some((i) => i.key === tab) ? tab : first} onChange={(key) => go(key === first ? {} : { tab: key })} items={items} /></StaffPageFrame>;
}
