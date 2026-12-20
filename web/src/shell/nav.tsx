import * as Icons from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { ObjectDef } from '../lib/types';
import { hasRoute, moduleNav } from '../modules/registry';

export const GROUPS: Array<{ key: string; label: string; icon: ReactNode }> = [
  { key: 'work', label: 'My work', icon: <Icons.CheckSquareOutlined /> },
  { key: 'crm', label: 'Relationships', icon: <Icons.ContactsOutlined /> },
  { key: 'care', label: 'Members and care', icon: <Icons.TeamOutlined /> },
  { key: 'scheduling', label: 'Scheduling', icon: <Icons.CalendarOutlined /> },
  { key: 'clinical', label: 'Clinical', icon: <Icons.MedicineBoxOutlined /> },
  { key: 'messaging', label: 'Messages', icon: <Icons.MessageOutlined /> },
  { key: 'documents', label: 'Documents', icon: <Icons.FolderOpenOutlined /> },
  { key: 'billing', label: 'Billing', icon: <Icons.DollarOutlined /> },
  { key: 'exchange', label: 'Plan data files', icon: <Icons.SwapOutlined /> },
  { key: 'compliance', label: 'Compliance', icon: <Icons.SafetyOutlined /> },
  { key: 'workforce', label: 'Workforce', icon: <Icons.IdcardOutlined /> },
  { key: 'reports', label: 'Reports', icon: <Icons.BarChartOutlined /> },
  { key: 'setup', label: 'Setup', icon: <Icons.SettingOutlined /> },
];

const iconFor = (name: string | undefined): ReactNode => {
  if (!name) return undefined;
  const pascal = name.split('-').map((p) => p[0]!.toUpperCase() + p.slice(1)).join('') + 'Outlined';
  const Component = (Icons as unknown as Record<string, React.ComponentType | undefined>)[pascal];
  return Component ? <Component /> : undefined;
};

export const objectPath = (def: ObjectDef) => (def.route && hasRoute(def.route) ? def.route : `/o/${def.key}`);

export interface NavEntry { key: string; label: string; path: string; icon?: ReactNode }
export interface NavGroup { key: string; label: string; icon: ReactNode; items: NavEntry[] }

/** The side menu: record types the person may see, plus dedicated screens, grouped. */
export function buildNav(objects: ObjectDef[], can: (permission: string) => boolean): NavGroup[] {
  return GROUPS.map((group) => {
    const dedicated = moduleNav().filter((n) => n.group === group.key && (!n.permission || can(n.permission))).sort((a, b) => (a.order ?? 50) - (b.order ?? 50)).map((n) => ({ key: n.key, label: n.label, path: n.path, icon: n.icon }));
    const paths = new Set(dedicated.map((d) => d.path));
    const records = objects
      .filter((o) => o.group === group.key && !o.hidden && can(`${o.key}.view`) && !paths.has(objectPath(o)))
      .map((o) => ({ key: `o:${o.key}`, label: o.plural, path: objectPath(o), icon: iconFor(o.icon) }));
    return { ...group, items: [...dedicated, ...records] };
  }).filter((group) => group.items.length);
}
