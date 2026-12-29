// What the menu of the console looks like, in Sales and in the rest of it: SupportSync's logo with the word Console on the navy ground, and at the foot who is signed in and as what.
import { Dropdown, type MenuProps } from 'antd';
import type { ReactNode } from 'react';
import { BrandLogo, BrandMark } from '../shell/Brand';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';

/** The mark for the phone's bar and the rail says Console too, so nobody takes the page for an agency's. */
export const consoleBrand = { to: '/console/today', label: 'Console home', name: 'SupportSync console', full: <BrandLogo tone="reversed" />, mark: <span className="fr-console-mark"><BrandMark /><i>Console</i></span>, place: <div className="fr-tag-line"><i className="fr-tag">Console</i></div> };
export function ConsoleFoot({ name, role, menu, children }: { name: string; role: string; menu: MenuProps; children?: ReactNode }) {
  return (
    <>
      {children}
      <Dropdown trigger={['click']} placement="topLeft" menu={menu}>
        <button type="button" className="fr-me" aria-label={`${name}, ${role}: account and sign out`}><Face name={name} /><span><b>{name}</b><small>{role}</small></span><Icon name="more" size={16} /></button>
      </Dropdown>
    </>
  );
}
