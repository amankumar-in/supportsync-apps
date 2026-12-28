// The help of one place of a record, beside its title: what it is, the one or two steps people come for, its difficult words, and the way to the whole topic in the Help panel.
// It opens with a press, on every device. The words are in place-help.ts; the topic it leads to is in articles.ts.
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Drop } from '../../ui/Drop';
import { Said } from '../../ui/ListBar';
import { Icon } from '../../ui/Icon';
import { openHelp } from './open-help';
import { TERMS, placeHelp } from './place-help';
import { rich } from './rich';
import '../../styles/help.css';

export function PlaceHelp({ object, place, row }: { object: string; place: string; /** As a line of a sheet, in words. */ row?: boolean }) {
  const help = placeHelp(object, place); const [open, setOpen] = useState(false); if (!help) return null;
  return (
    <Drop title={help.title} open={open} onOpen={setOpen} content={
      <div className="hp-place">
        <p>{help.what}</p>
        {help.steps && <ol>{help.steps.map((s) => <li key={s}>{rich(s)}</li>)}</ol>}
        {help.terms && <dl>{help.terms.map((t) => <div key={t}><dt>{TERMS[t]!.name}</dt><dd>{TERMS[t]!.means}</dd></div>)}</dl>}
        <Button type="link" onClick={() => { setOpen(false); openHelp(help.article); }}>Read the full guide</Button>
      </div>
    }>{row ? <button type="button" className="mt-act"><Icon name="help" size={20} />What this page is for</button> : <Button type="text" shape="circle" className="hp-ask" icon={<Icon name="help" size={20} />} aria-label={`Help: ${help.title}`} />}</Drop>
  );
}

/** A difficult word that says what it means when it is pressed or pointed at. */
export function Term({ of, children }: { of: keyof typeof TERMS; children?: ReactNode }) { return <Said words={TERMS[of].means}>{children ?? TERMS[of].name}</Said>; }
