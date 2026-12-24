// Text phrases in a note or form: type a period and a name, choose it, and the text goes in. Precedent: Epic SmartPhrases.
import { useQuery } from '@tanstack/react-query';
import { Input, Mentions } from 'antd';
import { createContext, useContext, type ReactNode } from 'react';
import { act } from '../../cards/data';
import { expand } from './expand';

export interface TextPhrase { id: string; shortcut: string; body: string; text: string; shared: boolean }
export interface PhraseList { can_share: boolean; fields: string[]; phrases: TextPhrase[] }
export const phrasesKey = (memberId?: string | null) => ['text-phrases', memberId ?? null];
const Context = createContext<TextPhrase[]>([]);

/** Around a staff form. Outside it (the member website, a public form) a long answer is a plain text box. */
export function Phrases({ memberId, children }: { memberId: string | null | undefined; children: ReactNode }) {
  const list = useQuery({ queryKey: phrasesKey(memberId), queryFn: () => act<PhraseList>('list_text_phrases', { member_id: memberId }), enabled: Boolean(memberId), staleTime: 60_000 });
  return <Context.Provider value={list.data?.phrases ?? []}>{children}</Context.Provider>;
}

export function PhraseArea({ value, onChange, autoSize = { minRows: 3, maxRows: 16 }, ...rest }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string; size?: 'large' | 'middle' | 'small'; autoSize?: { minRows: number; maxRows: number }; spellCheck?: boolean; status?: 'error' }) {
  const phrases = useContext(Context);
  if (!phrases.length || rest.disabled) return <Input.TextArea {...rest} autoSize={autoSize} value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <Mentions
      {...rest} data-phrases="" prefix={['.', '#']} split=" " autoSize={autoSize} value={value} onChange={(v) => onChange(expand(value, v, phrases))}
      validateSearch={(text) => /^[a-z0-9_-]{0,30}$/i.test(text)} filterOption={(text, o) => String(o.value).startsWith(text.toLowerCase())} notFoundContent={null}
      options={phrases.map((p) => ({ value: p.shortcut, label: <span className="cln-phrase"><strong>.{p.shortcut}</strong><span>{p.text}</span></span> }))}
    />
  );
}
