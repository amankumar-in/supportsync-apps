// Help: opens at the topic for the screen, searches the whole manual. Precedent: the help panels of Salesforce and Epic.
import { Button, Drawer, Tooltip } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { later } from '../../lib/ahead';
import { onOpenHelp } from './open-help';
import '../../styles/help.css';
import { Icon } from '../../ui/Icon';

const HelpTopics = later(() => import('./HelpTopics'), 'HelpTopics');
/** `named` is the button with its word, for the phone's More menu. */
export function HelpButton({ named = false, line = false }: { named?: boolean; /** A line of the menu, like its places. */ line?: boolean }) {
  const { pathname } = useLocation(); const [opened, setOpened] = useState<{ on: boolean; at: string; topic?: string }>({ on: false, at: '' }); useEffect(() => (line ? onOpenHelp((topic) => setOpened({ on: true, at: '', topic })) : undefined), [line]); const show = () => setOpened({ on: true, at: pathname });
  return (
    <>
      {line ? <button type="button" className="fr-area" title="Help" onClick={show}><Icon name="help" size={20} /><span>Help</span></button> : named ? <Button icon={<Icon name="help" />} onClick={show}>Help</Button> : <Tooltip title="Help"><Button type="text" icon={<Icon name="help" size={20} />} aria-label="Help" onClick={show} /></Tooltip>}
      <Drawer open={opened.on} onClose={() => setOpened((o) => ({ ...o, on: false }))} destroyOnHidden title="Help" size={420} mask={false} rootClassName="hp-drawer">
        <HelpTopics key={opened.topic} pathname={opened.at} topic={opened.topic} />
      </Drawer>
    </>
  );
}
