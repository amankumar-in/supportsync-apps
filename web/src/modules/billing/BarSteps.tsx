import { Button, Dropdown, type MenuProps } from 'antd';
import { Icon } from '../../ui/Icon';

type Step = { key: string; label: string; loading?: boolean; /** A step that changes something: the rule that hides such buttons finds it by this mark. */ saves?: boolean; run: () => void };
/** The steps of a bar of chosen rows: on a wide screen each is a button and the others stand under "More steps"; on a phone the two most used stand in the bar and every other one under the dots. */
export function BarSteps({ phone, steps, more, busy }: { phone: boolean; steps: Array<Step | false>; more: NonNullable<MenuProps['items']>; busy?: boolean }) {
  const all = steps.filter((s) => s !== false); const front = phone ? all.slice(0, 2) : all;
  const rest = [...all.slice(front.length).map((s) => ({ key: s.key, label: s.label, onClick: s.run })), ...more];
  return (
    <>
      {front.map((s) => <Button key={s.key} data-saves={s.saves || undefined} size="small" loading={s.loading} onClick={s.run}>{s.label}</Button>)}
      {rest.length > 0 && <Dropdown classNames={{ root: 'ss-sheet' }} trigger={['click']} menu={{ items: rest }}><Button size="small" loading={busy} aria-label="More steps">{phone ? <Icon name="more" /> : <>More steps<Icon name="down" size={12} /></>}</Button></Dropdown>}
    </>
  );
}
