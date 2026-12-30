// Settings, Spelling: the check itself, and the person's own words. Precedent: "Personal dictionary" of Google Docs.
import { App, Button, Input, Tag } from 'antd';
import { useState } from 'react';
import { usePreference } from '../../lib/preference';
import { plain } from '../../lib/spelling/words';
import { Section } from '../../ui/Page';
import { SwitchRow } from '../calendar/settings/common';
import { MOST_WORDS, OWN_WORDS, SPELLING_OFF } from '../../shell/Writing';

export function SpellingSettings() {
  const { message } = App.useApp(); const [words = [], setWords] = usePreference<string[]>(OWN_WORDS); const [off, setOff] = usePreference<boolean>(SPELLING_OFF); const [word, setWord] = useState('');
  const add = () => {
    const w = plain(word.trim()); if (!w) return; if (!/^\p{L}[\p{L}'-]*$/u.test(w)) { void message.error('Enter one word, with letters only.'); return; } if (words.length >= MOST_WORDS) { void message.error('Your dictionary is full. Remove some words first.'); return; }
    if (!words.includes(w)) setWords([...words, w]); setWord('');
  };
  return (
    <>
      <Section title="Spelling check"><SwitchRow label="Check spelling as you type" help="A red line stands under a word that may be wrong." checked={!off} onChange={(on) => setOff(!on)} /></Section>
      <Section title="Your dictionary" count={words.length || undefined}>
        <p className="l-quiet">Words that are right, such as names and short forms you use.</p>
        <form className="wr-add l-flex l-g8" onSubmit={(e) => { e.preventDefault(); add(); }}><Input id="spelling-word" aria-label="Add a word" value={word} maxLength={60} placeholder="Add a word" onChange={(e) => setWord(e.target.value)} /><Button htmlType="submit" disabled={!word.trim()}>Add</Button></form>
        {words.length > 0 && <div className="wr-own l-flex l-wrap l-g8 ss-gap-top">{[...words].sort().map((w) => <Tag key={w} closable onClose={(e) => { e.preventDefault(); setWords(words.filter((x) => x !== w)); }}>{w}</Tag>)}</div>}
      </Section>
    </>
  );
}
