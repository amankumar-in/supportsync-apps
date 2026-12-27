// The one layout of every page before the app opens, for staff, members and helpers: the logo row, the form straight on the page and a
// photograph. Beside the form on a wide screen; on a phone edge to edge between the logo row and the form. No card or box around the form.
// Precedent: SimplePractice's sign-in page; the owner chose this design on 2026-12-24.
import { Button, ConfigProvider, Dropdown } from 'antd';
import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { AUTH_PHOTO } from './auth-photo';

/** Fields and buttons of these pages are a size larger than inside the app. */
const SIZES = { token: { controlHeightLG: 50, borderRadiusLG: 10, fontSizeLG: 16 } };
const LANGUAGES = [{ key: 'en', label: 'English' }, { key: 'es', label: 'Español' }] as const;

export function AuthLanguage({ lang, label, onChange }: { lang: 'en' | 'es'; label: string; onChange: (lang: 'en' | 'es') => void }) {
  const now = LANGUAGES.find((l) => l.key === lang)!.label;
  return (
    <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [lang], items: LANGUAGES.map((l) => ({ key: l.key, label: <span lang={l.key}>{l.label}</span> })), onClick: ({ key }) => onChange(key as 'en' | 'es') }}>
      <Button type="text" className="ss-auth-lang" aria-label={`${label}: ${now}`}><Icon name="globe" size={20} /><span lang={lang}>{now}</span></Button>
    </Dropdown>
  );
}

/** `picture` is an agency's own picture; `null` shows ours, and `undefined` none yet, so that ours does not flash before theirs. No words stand on it.
 *  `art` stands in the photograph's place where a side has a face of its own (the member website's drawing), so that nobody takes one sign-in for the other. */
export function AuthShell({ brand, tools, footer, picture, art, children }: { brand: ReactNode; tools?: ReactNode; footer?: ReactNode; picture?: string | null; art?: ReactNode; children: ReactNode }) {
  return (
    <ConfigProvider theme={SIZES}>
      <div className="ss-auth">
        <header className="ss-auth-top">{brand}<div className="ss-auth-tools">{tools}</div></header>
        <div className="ss-auth-panel" aria-hidden="true">
          {picture ? <img src={picture} alt="" className="ss-auth-art" data-own /> : art ? art : picture === null && <img {...AUTH_PHOTO} alt="" className="ss-auth-art" fetchPriority="high" />}
        </div>
        <main className="ss-auth-main"><div className="ss-auth-form-wrap">{children}</div></main>
        <footer className="ss-auth-footer">{footer}</footer>
      </div>
    </ConfigProvider>
  );
}
