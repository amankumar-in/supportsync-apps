// Bringing back the page of an official site, the same way for exclusion checks and for licenses: open the site, take a screenshot or save a PDF, drop it here.
// Follows the identity checks of Stripe: a few short numbered steps, the file shown at once, and nothing to choose about the computer.
import { Button, Upload } from 'antd';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ApiError } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import '../../../styles/workforce.css';

const TYPES = ['application/pdf', 'image/png', 'image/jpeg']; const MOST = 8;
export const failure = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
/** The body of a form that carries pages. Empty values are left out. */
export function pagesForm(values: Record<string, string | null | undefined>, files: File[] = []): FormData {
  const form = new FormData(); for (const [k, v] of Object.entries(values)) if (v) form.append(k, v); for (const f of files) form.append('files', f, f.name || 'Screenshot.png'); return form;
}

export const Steps = ({ children }: { children: ReactNode }) => <ol className="wf-steps l-list">{children}</ol>;
export const Step = ({ n, title, children }: { n: number; title: ReactNode; children?: ReactNode }) => <li><h3><span aria-hidden>{n}</span>{title}</h3>{children && <div>{children}</div>}</li>;
/** A link that leaves for the official site, drawn as the button it is. */
export const SiteLink = ({ href, children }: { href: string; children: ReactNode }) => <Button href={href} target="_blank" rel="noopener noreferrer" icon={<Icon name="forward" />}>{children}</Button>;

const Keys = ({ of }: { of: string[] }) => <span className="wf-keys">{of.map((k) => <kbd key={k} className="ss-kbd">{k}</kbd>)}</span>;
/** The keys for a Mac and for Windows stand side by side, so that nobody has to choose. */
export function HowToSave() {
  return (
    <div className="wf-howto">
      <div><b>Screenshot</b><dl><div><dt>Mac</dt><dd><Keys of={['Control', 'Shift', 'Command', '4']} /></dd></div><div><dt>Windows</dt><dd><Keys of={['Windows', 'Shift', 'S']} /></dd></div></dl></div>
      <div><b>PDF</b><dl><div><dt>Mac</dt><dd><Keys of={['Command', 'P']} /></dd></div><div><dt>Windows</dt><dd><Keys of={['Ctrl', 'P']} /></dd></div></dl><p>Don’t print it. Choose <b>Save as PDF</b>, then click <b>Save</b>.</p></div>
    </div>
  );
}

/** The place the page goes: dropped, chosen or pasted from anywhere on the screen. `missing` is said here when somebody saves without a page. */
export function DropPage({ files, onChange, missing, busy, label = 'Paste or drop it here' }: { files: File[]; onChange: (files: File[]) => void; missing?: ReactNode; busy?: boolean; label?: string }) {
  const box = useRef<HTMLDivElement>(null); const latest = useRef(files);
  useEffect(() => { latest.current = files; }, [files]);
  // Several files dropped together arrive one by one, before the next drawing: each is added to the ones that came before it.
  const add = useCallback((more: File[]) => { const good = more.filter((f) => TYPES.includes(f.type)); if (good.length) { latest.current = [...latest.current, ...good].slice(0, MOST); onChange(latest.current); } }, [onChange]);
  useEffect(() => { const paste = (e: ClipboardEvent) => { const got = [...(e.clipboardData?.files ?? [])]; if (!got.length) return; e.preventDefault(); add(got); }; window.addEventListener('paste', paste); return () => window.removeEventListener('paste', paste); }, [add]);
  useEffect(() => { if (missing) box.current?.scrollIntoView({ block: 'center' }); }, [missing]);
  const shown = useMemo(() => files.map((f) => ({ f, url: f.type === 'application/pdf' ? null : URL.createObjectURL(f) })), [files]);
  useEffect(() => () => { for (const s of shown) if (s.url) URL.revokeObjectURL(s.url); }, [shown]);
  return (
    <div ref={box} className={missing ? 'wf-drop is-missing' : 'wf-drop'}>
      {shown.length > 0 && <ul className="wf-pages l-list">{shown.map(({ f, url }, i) => <li key={`${f.name}${i}`}>{url ? <img src={url} alt="" /> : <Icon name="file" size={24} />}<span className="l-any">{f.name || 'Screenshot'}</span><Button type="text" size="small" icon={<Icon name="close" />} disabled={busy} aria-label={`Remove ${f.name || 'screenshot'}`} onClick={() => onChange(files.filter((_, n) => n !== i))} /></li>)}</ul>}
      {files.length < MOST && <Upload.Dragger accept=".pdf,.png,.jpg,.jpeg" multiple showUploadList={false} disabled={busy} beforeUpload={(f) => { add([f as unknown as File]); return false; }}><p>{files.length ? 'Add another page' : label}</p></Upload.Dragger>}
      {missing && <p className="l-bad" role="alert">{missing}</p>}
    </div>
  );
}
