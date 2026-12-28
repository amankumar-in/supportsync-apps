// The parts of Licenses and certifications (Lookups.tsx): what the server answers, the reading of a page, and the panels in which a credential is checked or its proof is added.
import { App, Button, Drawer, Form, Input, Radio, Select, type FormInstance } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, fileBytes } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DateInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Notice, Nothing, Standing as Status, type Situation, type Tone } from '../../../ui/Page';
import { PdfPages } from '../../documents/PdfPages';
import { DropPage, failure, HowToSave, pagesForm, SiteLink, Step, Steps } from './OfficialPage';
import '../../../styles/lookups.css';

// ---------- What the server answers (api/src/modules/workforce/lookups) ----------
export type Shown = 'current' | 'on_file' | 'done' | 'expired' | 'expires_soon' | 'hr_review' | 'not_found' | 'missing_evidence' | 'not_checked' | 'cleared_by_hr' | 'cannot_work';
export interface Item { key: string; group: string; label: string; type: string; kind: 'lookup' | 'upload' | 'date'; links: Array<{ label: string; url: string }>; steps: string; numberLabel?: string | null; expires: boolean; hasDiscipline: boolean; pagesNeeded: number; askName: boolean }
export interface SavedPage { id: string; name: string; mime: string }
export interface Check { id: string; item: string; state: Shown; answer: string | null; number: string | null; expires_on: string | null; done_on: string | null; read: string[]; pages: SavedPage[]; by: string; at: string; decision: { result: 'yes' | 'no'; note: string; by: string; at: string } | null }
export interface Credential { id: string; user_id: string; name: string; type: string | null; number: string | null; expires_on: string | null; done_on: string | null; item: string | null; state: Shown; check: Check | null }
export interface Board { today: string; me: string; mayManage: boolean; items: Item[]; people: Array<{ user_id: string; name: string; title: string | null; image: string | null }>; credentials: Credential[] }
interface Read { number: string; expires: string; status: string; name: boolean; many: boolean; otherType: string; readable: boolean }

/** In the order of a work list: what needs somebody stands first. */
export const STATES: Record<Shown, { label: string; tone: Tone }> = {
  hr_review: { label: 'On hold for HR', tone: 'warn' }, expired: { label: 'Expired', tone: 'bad' }, not_found: { label: 'Not found', tone: 'warn' }, missing_evidence: { label: 'Missing proof', tone: 'warn' }, expires_soon: { label: 'Expires soon', tone: 'warn' }, not_checked: { label: 'Not checked', tone: 'none' },
  cannot_work: { label: 'Can’t work', tone: 'bad' }, cleared_by_hr: { label: 'Cleared by HR', tone: 'good' }, current: { label: 'Current', tone: 'good' }, on_file: { label: 'On file', tone: 'good' }, done: { label: 'Done', tone: 'good' },
};
export const StateTag = ({ state }: { state: Shown }) => <Status tone={STATES[state].tone}>{STATES[state].label}</Status>;
export const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** One send at a time. A reason that belongs to a field stands at the field, any other over the buttons of the panel. */
export function useSend(form?: FormInstance) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const going = useRef(false);
  const send = async (work: () => Promise<void>) => {
    if (going.current) return; going.current = true; setBusy(true);
    try { await work(); } catch (e) {
      const here = new Set(form?.getFieldsError().map((f) => String(f.name[0])) ?? []); const at = e instanceof ApiError ? e.fields.filter((f) => here.has(f.path)) : [];
      if (form && at.length) { form.setFields(at.map((f) => ({ name: f.path, errors: [f.message] }))); form.scrollToField(at[0]!.path, { block: 'center' }); } else void message.error(failure(e));
    } finally { going.current = false; setBusy(false); }
  };
  return { busy, send, message };
}

// ---------- The pages somebody brings, and what was read from them ----------
const uniq = (values: string[]) => [...new Set(values.filter(Boolean))];
/** All pages together. The page of a revoked list has no name and no number of its own, so one page that fits is enough. */
function together(files: File[], reads: Map<File, Read | null>) {
  const back = files.flatMap((f) => { const r = reads.get(f); return r === undefined ? [] : [r]; }); const ok = back.filter((r): r is Read => Boolean(r?.readable));
  const numbers = uniq(ok.map((r) => r.number)); const dates = uniq(ok.map((r) => r.expires)); const many = numbers.length > 1 || dates.length > 1 || (!numbers.length && ok.some((r) => r.many));
  return { reading: back.length < files.length, any: back.length > 0, readable: ok.length > 0, many, number: many ? '' : numbers[0] ?? '', expires: many ? '' : dates[0] ?? '', status: uniq(ok.map((r) => r.status))[0] ?? '', name: ok.some((r) => r.name), otherType: uniq(ok.map((r) => r.otherType))[0] ?? '' };
}
type Together = ReturnType<typeof together>;

function usePages(userId: string | undefined, item: Item | undefined) {
  const [files, setFiles] = useState<File[]>([]); const [reads, setReads] = useState<Map<File, Read | null>>(() => new Map()); const sent = useRef(new Set<File>());
  const change = (next: File[]) => {
    setFiles(next); if (!userId || !item) return;
    for (const f of next) {
      if (sent.current.has(f)) continue; sent.current.add(f); const keep = (r: Read | null) => setReads((now) => new Map(now).set(f, r));
      void api<Read>('/api/workforce/lookups/read', { method: 'POST', body: pagesForm({ userId, item: item.key }, [f]) }).then(keep, () => keep(null));
    }
  };
  const clear = () => { setFiles([]); setReads(new Map()); sent.current = new Set(); };
  return { files, change, clear, page: useMemo(() => together(files, reads), [files, reads]) };
}

const plain = (s: string) => s.replace(/[^a-z0-9]/gi, '').toUpperCase();
const differs = (key: 'number' | 'expires', here: string | null | undefined, page: string) => Boolean(here && page && (key === 'number' ? plain(here) !== plain(page) : here !== page));

/** What the page said about itself, and what does not fit. It never stops a save. */
function PageNotes({ page, item, name, onFile }: { page: Together; item: Item; name: string; /** Adding proof: what was saved before. */ onFile?: Credential }) {
  if (page.reading) return <p className="l-quiet" role="status">Reading your page…</p>; if (!page.any) return null;
  const nothing = !page.many && !page.number && !page.expires && (item.kind === 'lookup' || !page.readable);
  const of: Array<Situation | false> = [
    nothing && { tone: 'warn', title: 'We couldn’t read this page', why: onFile ? undefined : item.kind === 'upload' ? 'Type the date if it has one.' : item.expires ? 'Type the number and date.' : 'Type the number.' },
    page.readable && !page.name && { tone: 'warn', title: `We didn’t see ${name}’s name`, why: 'Make sure it’s the right person.' },
    page.otherType !== '' && { tone: 'warn', title: `This page says “${page.otherType}”`, why: `You picked ${item.label}.` },
    page.many && { tone: 'warn', title: 'More than one match on this page', why: onFile ? undefined : 'Nothing was filled in. Type the right one.' },
    onFile !== undefined && differs('number', onFile.number, page.number) && { tone: 'warn', title: `This page says ${page.number}`, why: `On file: ${onFile.number}` },
    onFile !== undefined && differs('expires', onFile.expires_on, page.expires) && { tone: 'warn', title: `This page says ${formatDate(page.expires)}`, why: `On file: ${formatDate(onFile.expires_on)}` },
  ];
  return <>{page.status && <p>Status on the page: <b>{page.status}</b></p>}<Notice of={of} /></>;
}

/** Where to look, how to save the page, and where it goes. */
function lookSteps(item: Item, name: string, drop: React.ReactNode) {
  return (
    <>
      <Step n={1} title={`Look up ${firstOf(name)}`}><p>{item.steps}</p><div className="l-flex l-wrap l-g8">{item.links.map((l) => <SiteLink key={l.url} href={l.url}>{/^open /i.test(l.label) ? l.label : `Open ${l.label}`}</SiteLink>)}</div></Step>
      <Step n={2} title="Take a screenshot, or save as PDF">{item.pagesNeeded > 1 && <p>Do this for both searches.</p>}<HowToSave /></Step>
      <Step n={3} title="Drop it here">{drop}</Step>
    </>
  );
}
const missingWords = (item: Item) => (item.pagesNeeded > 1 ? 'Add both pages here: their certification and the revoked list. You can also add them later.' : item.kind === 'upload' ? 'Add the file here, or add it later.' : 'Add your screenshot or PDF here, or add it later.');

// ---------- Checking one credential ----------
type Answer = 'current' | 'expired' | 'discipline' | 'not_found';
interface Values { answer?: Answer; number?: string; expires?: string; done?: string; name?: string; clearedToStart?: 'yes' | 'no' }
type FromPage = 'number' | 'expires';
const answersOf = (item: Item): Array<[Answer, string]> => [
  ['current', item.expires ? 'It’s current' : 'It’s active'], ...(item.expires ? [['expired', 'Expired or not active'] as [Answer, string]] : []),
  ...(item.hasDiscipline ? [['discipline', item.pagesNeeded > 1 ? 'They’re on the revoked list' : 'It shows discipline'] as [Answer, string]] : []), ['not_found', 'Couldn’t find them'],
];
/** What happens next, under the chosen answer. */
const nextOf = (answer: Answer, item: Item, first: string) => ({
  current: `It goes to ${first}’s credentials.${item.expires ? ' HR gets a reminder before it expires.' : ''}`, expired: `${first} can’t do work that needs this until it’s current again. HR gets a task.`,
  discipline: `${first} is on hold for work that needs this. HR reads the details and decides.`, not_found: `Check the spelling, former names, and number first. ${first} can’t do work that needs this until HR settles it.`,
})[answer];

const groups = (items: Item[]) => [...new Set(items.map((i) => i.group))].map((g) => ({ label: g, options: items.filter((i) => i.group === g).map((i) => ({ value: i.key, label: i.label })) }));
const Foot = ({ children }: { children: React.ReactNode }) => <div className="l-mid l-flex l-g8 l-end">{children}</div>;

/** Adds a credential, or checks one again: then the person and the credential are known (`of`). */
export function CheckDrawer({ board, of, onClose, onSaved }: { board: Board; of?: Credential; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm<Values>(); const { busy, send, message } = useSend(form); const [userId, setUserId] = useState(of?.user_id); const [key, setKey] = useState(of?.item ?? undefined);
  const item = board.items.find((i) => i.key === key); const person = board.people.find((p) => p.user_id === userId); const own = userId === board.me; const ready = item && person && !own ? item : null;
  const { files, change, clear, page } = usePages(userId, item); const [missing, setMissing] = useState(0); const dropAt = useRef<HTMLDivElement>(null);
  // A value somebody typed, and the number on file, are never replaced by what the page says.
  const [typed, setTyped] = useState<Record<FromPage, boolean>>({ number: Boolean(of?.number), expires: false });
  const answer = Form.useWatch('answer', form); const number = Form.useWatch('number', form); const expires = Form.useWatch('expires', form); const values = { number, expires };
  const filled = useRef(false);
  // A page that is taken out again takes its values with it.
  useEffect(() => { if (!page.any && !filled.current) return; filled.current = page.any; for (const k of ['number', 'expires'] as const) if (!typed[k]) form.setFieldValue(k, page[k] || undefined); }, [page, typed, form]);
  useEffect(() => { if (missing) dropAt.current?.scrollIntoView({ block: 'center' }); }, [missing]);
  const restart = () => { form.resetFields(); clear(); setMissing(0); setTyped({ number: Boolean(of?.number), expires: false }); };
  const same = board.items.filter((i) => i.type === of?.type); const choices = of && same.length ? same : board.items;
  const lacks = ready !== null && ready.kind !== 'date' && files.length < ready.pagesNeeded;

  const save = async (without: boolean) => {
    if (!ready || !userId) return; let v: Values; try { v = await form.validateFields(); } catch { return; }
    if (lacks && !without) { setMissing((n) => n + 1); return; }
    await send(async () => {
      const read = (['number', 'expires'] as const).filter((k) => v[k] && !typed[k] && v[k] === page[k]);
      await api('/api/workforce/lookups', { method: 'POST', body: pagesForm({ userId, item: ready.key, credentialId: of?.id, answer: v.answer, number: v.number?.trim(), expires: v.expires, done: v.done, name: ready.askName ? of?.name ?? v.name?.trim() : undefined, clearedToStart: v.clearedToStart, read: read.join(',') }, files) });
      void message.success(ready.kind === 'date' ? 'Date saved' : lacks ? 'Saved without proof' : 'Proof saved'); onSaved();
    });
  };

  /** Under a field: that it was read, or what the page says instead. */
  const extra = (k: FromPage) => {
    if (!page[k]) return undefined; if (!typed[k] && values[k] === page[k]) return 'We read this from your page'; if (values[k] && !differs(k, values[k], page[k])) return undefined;
    return <>Your page says {k === 'number' ? page.number : formatDate(page.expires)}. <Button type="link" size="small" onClick={() => setTyped((now) => ({ ...now, [k]: false }))}>Use it</Button></>;
  };
  const late = answer === 'discipline' ? 'That date has passed. Leave it empty.' : ready?.kind === 'upload' ? 'That date has passed. Ask for a current one.' : 'That date has passed. Choose “Expired or not active” instead.';
  const need = ready?.kind === 'lookup' && (!answer || answer === 'current');
  const expiresField = ready?.expires && (
    <Form.Item name="expires" label="Expires" extra={extra('expires')} dependencies={['answer']} rules={[...(need ? [{ required: true, message: 'Expiration date is required.' }] : []), { validator: (_: unknown, day?: string) => (day && day < board.today && answer !== 'expired' ? Promise.reject(new Error(late)) : Promise.resolve()) }]}><DateInput what="Expiration date" /></Form.Item>
  );
  const drop = ready && (
    <div ref={dropAt} className="lk-drop">
      <DropPage files={files} onChange={change} busy={busy} missing={missing > 0 && lacks ? missingWords(ready) : undefined} />
      {missing > 0 && lacks && <div><Button data-saves disabled={busy} onClick={() => void save(true)}>Save without it</Button></div>}
      <PageNotes page={page} item={ready} name={firstOf(person!.name)} />
    </div>
  );
  return (
    <Drawer open title={of ? (of.check ? 'Check again' : 'Check now') : 'Add credential'} size={640} rootClassName="ss-form-drawer" onClose={onClose} destroyOnHidden
      footer={<Foot><Button onClick={onClose}>Cancel</Button>{ready && <Button type="primary" loading={busy} onClick={() => void save(false)}>{ready.kind === 'date' ? 'Save the date' : 'Save proof'}</Button>}</Foot>}>
      <Form form={form} layout="vertical" initialValues={{ number: of?.number ?? undefined }} data-unsaved={files.length > 0 ? true : undefined}
        onValuesChange={(changed: Values) => { if ('number' in changed) setTyped((now) => ({ ...now, number: true })); if ('expires' in changed) setTyped((now) => ({ ...now, expires: true })); }}>
        {of ? <p className="l-strong">{[person?.name, of.item ? of.name : null].filter(Boolean).join(' · ')}</p>
          : <Form.Item label="Who is it for?" required><Select aria-label="Who is it for?" placeholder="Select" value={userId} onChange={(v) => { restart(); setUserId(v); }} disabled={busy} showSearch={searchBox(board.people.length)} options={board.people.map((p) => ({ value: p.user_id, label: p.name }))} /></Form.Item>}
        {!of?.item && <Form.Item label="Credential" required><Select aria-label="Credential" placeholder="Select" value={key} onChange={(v) => { restart(); setKey(v); }} disabled={busy} showSearch={searchBox(choices.length)} options={groups(choices)} /></Form.Item>}
        {own && <Notice of={[{ tone: 'info', title: 'Someone else has to check yours.' }]} />}
        {ready?.kind === 'date' && (
          <>
            <p>{ready.steps}</p>
            <Form.Item name="done" label="Date it was done" rules={[{ required: true, message: 'Date is required.' }]}><DateInput max={board.today} what="Date" /></Form.Item>
            {ready.type === 'background_check' && <Form.Item name="clearedToStart" label="Are they cleared to start?" rules={[{ required: true, message: 'Cleared to start is required.' }]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>}
          </>
        )}
        {ready?.kind === 'upload' && (
          <>
            {ready.askName && !of && <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={200} /></Form.Item>}
            <p>{ready.steps}</p>{drop}
            <div className="lk-fields l-mt12">{expiresField}</div>
          </>
        )}
        {ready?.kind === 'lookup' && (
          <Steps>
            {lookSteps(ready, person!.name, drop)}
            <Step n={4} title="What did it say?">
              <Form.Item name="answer" className="wf-full" rules={[{ required: true, message: 'Choose what the page said.' }]}>
                <Radio.Group aria-label="What did it say?" className="pg-choose is-noted lk-answers" options={answersOf(ready).map(([value, label]) => ({ value, label: <><b>{label}</b>{answer === value && <span>{nextOf(value, ready, firstOf(person!.name))}</span>}</> }))} />
              </Form.Item>
              {answer !== 'not_found' && (
                <div className="lk-fields">
                  <Form.Item name="number" label={ready.numberLabel ?? 'Number'} extra={extra('number')} rules={need ? [{ required: true, whitespace: true, message: `${ready.numberLabel ?? 'Number'} is required.` }] : []}><Input maxLength={60} autoComplete="off" /></Form.Item>
                  {expiresField}
                </div>
              )}
            </Step>
          </Steps>
        )}
      </Form>
    </Drawer>
  );
}

/** The page that was missing when the check was saved. What was typed then stays. */
export function ProofDrawer({ of, item, name, onClose, onSaved }: { of: Credential; item: Item; name: string; onClose: () => void; onSaved: () => void }) {
  const { busy, send, message } = useSend(); const { files, change, page } = usePages(of.user_id, item); const [asked, setAsked] = useState(0); const none = asked > 0 && !files.length;
  const save = () => { if (!files.length) { setAsked((n) => n + 1); return; } void send(async () => { await api(`/api/workforce/lookups/${of.id}/proof`, { method: 'POST', body: pagesForm({}, files) }); void message.success('Proof added'); onSaved(); }); };
  const drop = <div className="lk-drop"><DropPage files={files} onChange={change} busy={busy} missing={none ? 'Add the screenshot or PDF first.' : undefined} /><PageNotes page={page} item={item} name={firstOf(name)} onFile={of} /></div>;
  return (
    <Drawer open title="Add proof" size={640} rootClassName="ss-form-drawer" onClose={onClose} destroyOnHidden footer={<Foot><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={save}>Add proof</Button></Foot>}>
      <div data-unsaved={files.length > 0 ? true : undefined}><p className="l-strong">{name} · {of.name}</p>{item.kind === 'lookup' ? <Steps>{lookSteps(item, name, drop)}</Steps> : <><p>{item.steps}</p>{drop}</>}</div>
    </Drawer>
  );
}

// ---------- The saved pages ----------
function PageView({ page }: { page: SavedPage }) {
  const [data, setData] = useState<ArrayBuffer | null>(null); const [problem, setProblem] = useState<string | null>(null); const [tries, setTries] = useState(0);
  // Asked once per opening, because every opening is written down.
  useEffect(() => { let gone = false; setProblem(null); fileBytes(`/api/workforce/lookups/pages/${page.id}`).then((d) => { if (!gone) setData(d); }, (e: unknown) => { if (!gone) setProblem(failure(e)); }); return () => { gone = true; }; }, [page.id, tries]);
  const picture = useMemo(() => (data && page.mime !== 'application/pdf' ? URL.createObjectURL(new Blob([data], { type: page.mime })) : null), [data, page.mime]); useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
  if (problem) return <Nothing title="Could not open this page" action={<Button onClick={() => setTries((n) => n + 1)}>Try again</Button>}>{problem}</Nothing>;
  return <div className="lk-page" tabIndex={0} role="group" aria-label={page.name}>{page.mime === 'application/pdf' ? <PdfPages data={data} /> : picture && <img src={picture} alt={page.name} />}</div>;
}
export function SavedPages({ pages }: { pages: SavedPage[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return <ul className="lk-pages l-list">{pages.map((p) => <li key={p.id}><Button type="link" icon={<Icon name="file" />} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}><span className="l-any">{p.name}</span></Button>{open === p.id && <PageView page={p} />}</li>)}</ul>;
}
