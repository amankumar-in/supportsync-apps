// Settings, Spelling: the check itself, and the person's own words. Precedent: "Personal dictionary" of Google Docs.
import { App, Button, Card, Form, Input, Switch, Tag } from 'antd';
import { useState } from 'react';
import { usePreference } from '../../lib/preference';
import { plain } from '../../lib/spelling/words';
import { MOST_WORDS, OWN_WORDS, SPELLING_OFF } from '../../shell/Writing';

export function SpellingSettings() {
  const { message } = App.useApp(); const [words = [], setWords] = usePreference<string[]>(OWN_WORDS); const [off, setOff] = usePreference<boolean>(SPELLING_OFF); const [word, setWord] = useState('');
  const add = () => {
    const w = plain(word.trim()); if (!w) return; if (!/^\p{L}[\p{L}'-]*$/u.test(w)) { void message.error('Enter one word, with letters only.'); return; } if (words.length >= MOST_WORDS) { void message.error('Your dictionary is full. Remove some words first.'); return; }
    if (!words.includes(w)) setWords([...words, w]); setWord('');
  };
  return (
    <Card>
      <Form layout="vertical" className="ss-settings-form" requiredMark={false} onFinish={add}>
        <Form.Item label="Check spelling as you type" htmlFor="spelling-on"><Switch id="spelling-on" checked={!off} onChange={(on) => setOff(!on)} checkedChildren="On" unCheckedChildren="Off" /></Form.Item>
        <Form.Item label="Your dictionary" htmlFor="spelling-word">
          <div className="l-flex l-g8"><Input id="spelling-word" value={word} maxLength={60} placeholder="Add a word" onChange={(e) => setWord(e.target.value)} /><Button htmlType="submit" disabled={!word.trim()}>Add</Button></div>
        </Form.Item>
        {words.length > 0 && <div className="wr-own l-flex l-wrap l-g8">{[...words].sort().map((w) => <Tag key={w} closable onClose={(e) => { e.preventDefault(); setWords(words.filter((x) => x !== w)); }}>{w}</Tag>)}</div>}
      </Form>
    </Card>
  );
}
