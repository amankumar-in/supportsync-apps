// Staff › Credentials › Licenses and certifications. Follows Verifiable and Medallion: one list of credentials with one status each, and a check that shows only the steps of the credential
// somebody picked: open the official site, bring back its page, confirm what was read from it, save. Nobody checks their own.
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, download } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Facts, Fold, Folds, MoreActions, Notice, Nothing, Section } from '../../../ui/Page';
import { Loading } from './helpers';
import { CheckDrawer, firstOf, ProofDrawer, SavedPages, STATES, StateTag, useSend, type Board, type Check, type Credential, type Item, type Shown } from './LookupParts';
import { failure } from './OfficialPage';
import { useWorkforce, useWorkforceRefresh } from './shared';

const ORDER = Object.keys(STATES) as Shown[];
/** What the PDF of a person leaves out: only a date is kept of these. */
const DATE_ONLY = ['tb_test', 'immunization', 'fingerprint_clearance', 'background_check'];
const inPdf = (c: Credential) => !DATE_ONLY.includes(String(c.type));
const addressOf = (id: string) => `/workforce/credentials?tab=lookups&credential=${id}`;

/** Every credential of one person with its saved pages, in one file. */
function useProofFile() {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  return (userId: string) => { if (busy) return; setBusy(true); download(`/api/workforce/lookups/people/${encodeURIComponent(userId)}/proof`).catch((e: unknown) => void message.error(failure(e))).finally(() => setBusy(false)); };
}

export function LookupsTab({ adding, setAdding }: { adding: boolean; setAdding: (on: boolean) => void }) {
  const query = useWorkforce<Board>('lookups'); const [params, setParams] = useSearchParams(); const refresh = useWorkforceRefresh(); const opened = params.get('credential');
  const close = () => setParams((now) => { const next = new URLSearchParams(now); next.delete('credential'); return next; }, { replace: true });
  // A reload that fails later leaves the list and an open panel as they are.
  return (
    <Loading query={{ ...query, error: query.data ? null : query.error }} rows={8}>{(board) => (
      <>
        <CredentialList board={board} onAdd={() => setAdding(true)} />
        {adding && board.mayManage ? <CheckDrawer board={board} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />
          : opened && <Opened key={opened} board={board} of={board.credentials.find((c) => c.id === opened)} onClose={close} />}
      </>
    )}</Loading>
  );
}

function CredentialList({ board, onAdd }: { board: Board; onAdd: () => void }) {
  const [q, setQ] = useState(''); const [state, setState] = useState<Shown | 'all'>('all'); const savePdf = useProofFile();
  const names = new Map(board.people.map((p) => [p.user_id, p.name])); const nameOf = (c: Credential) => names.get(c.user_id) ?? '';
  const all = board.credentials; const found = ORDER.filter((s) => all.some((c) => c.state === s)); const now = state !== 'all' && found.includes(state) ? state : 'all'; const text = q.trim().toLowerCase();
  const rows = all.filter((c) => (now === 'all' || c.state === now) && (!text || [nameOf(c), c.name, c.number].some((v) => String(v ?? '').toLowerCase().includes(text))))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || nameOf(a).localeCompare(nameOf(b)) || a.name.localeCompare(b.name));
  const columns: ColumnsType<Credential> = [
    { title: 'Staff member', key: 'who', sorter: (a, b) => nameOf(a).localeCompare(nameOf(b)), render: (_, c) => <Link to={addressOf(c.id)} className="ss-row-link">{nameOf(c)}</Link> },
    { title: 'Credential', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, c) => c.name },
    { title: 'Number', key: 'number', render: (_, c) => c.number ?? '' },
    { title: 'Expires', key: 'expires', sorter: (a, b) => String(a.expires_on ?? '9999').localeCompare(String(b.expires_on ?? '9999')), render: (_, c) => formatDate(c.expires_on) },
    { title: 'Last checked', key: 'checked', sorter: (a, b) => String(a.check?.at ?? '').localeCompare(String(b.check?.at ?? '')), render: (_, c) => formatDate(c.check?.at) },
    { title: 'Status', key: 'state', render: (_, c) => <StateTag state={c.state} /> },
    { title: 'Actions', key: 'act', align: 'right', render: (_, c) => inPdf(c) && <MoreActions label={`Actions for ${nameOf(c)}, ${c.name}`} items={[{ key: 'pdf', label: 'Save all as PDF', onClick: () => savePdf(c.user_id) }]} /> },
  ];
  if (!all.length) return <Nothing title="No credentials" action={board.mayManage ? <Button onClick={onAdd}>Add credential</Button> : undefined} />;
  return (
    <div className="wf-stack l-flex l-col l-g16">
      {(all.length > 7 || found.length > 1) && (
        <div className="wf-filters">
          {all.length > 7 && <Input.Search allowClear className="wf-search" placeholder="Search credentials" aria-label="Search credentials" value={q} onChange={(e) => setQ(e.target.value)} />}
          {found.length > 1 && <Select aria-label="Status" value={now} onChange={setState} options={[{ value: 'all' as const, label: `All (${all.length})` }, ...found.map((s) => ({ value: s, label: `${STATES[s].label} (${all.filter((c) => c.state === s).length})` }))]} />}
        </div>
      )}
      <DataTable<Credential> opens={{ to: (c) => addressOf(c.id) }} rowKey="id" size="middle" columns={columns} dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} cards={['Credential', 'Status']} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Nothing title="No matches" action={<Button onClick={() => { setQ(''); setState('all'); }}>Clear filters</Button>} /> }} />
    </div>
  );
}

const numberName = (item?: Item) => item?.numberLabel ?? 'Number';
const READ: Record<string, string> = { number: 'Number', expires: 'Expiration date' };
const decided = (k: Check): Array<[string, React.ReactNode] | null> => (k.decision ? [['Decision', k.decision.result === 'yes' ? 'Yes, they can work' : 'No, they can’t'], ['Reason', <span className="l-preline">{k.decision.note}</span>], ['Decided', `${formatDateTime(k.decision.at)} · ${k.decision.by}`]] : []);
const checkedBy = (k: Check): Array<[string, React.ReactNode] | null> => [['Checked', `${formatDateTime(k.at)} · ${k.by}`], k.read.length > 0 ? ['Read from the page', k.read.map((r) => READ[r] ?? r).join(', ')] : null, ...decided(k)];
const stateThen = (k: Check): Shown => (k.decision ? (k.decision.result === 'yes' ? 'cleared_by_hr' : 'cannot_work') : k.state);

/** One credential, and in the same place its check or its missing page. */
function Opened({ board, of, onClose }: { board: Board; of?: Credential; onClose: () => void }) {
  const refresh = useWorkforceRefresh(); const [doing, setDoing] = useState<'check' | 'proof' | null>(null); const back = () => setDoing(null); const saved = () => { setDoing(null); refresh(); };
  if (!of) return <Drawer open title="Credential" size={640} onClose={onClose} footer={<div className="l-flex l-end"><Button onClick={onClose}>Close</Button></div>}><Nothing title="This credential is not here">It was removed, or the person is no longer active.</Nothing></Drawer>;
  const item = board.items.find((i) => i.key === of.item); const name = board.people.find((p) => p.user_id === of.user_id)?.name ?? '';
  if (doing === 'check') return <CheckDrawer board={board} of={of} onClose={back} onSaved={saved} />;
  if (doing === 'proof' && item) return <ProofDrawer of={of} item={item} name={name} onClose={back} onSaved={saved} />;
  return <Details board={board} of={of} item={item} name={name} onClose={onClose} onCheck={() => setDoing('check')} onProof={() => setDoing('proof')} onDecided={refresh} />;
}

function Details({ board, of, item, name, onClose, onCheck, onProof, onDecided }: { board: Board; of: Credential; item?: Item; name: string; onClose: () => void; onCheck: () => void; onProof: () => void; onDecided: () => void }) {
  const k = of.check; const first = firstOf(name); const [form] = Form.useForm<{ result: 'yes' | 'no'; note: string }>(); const { busy, send, message } = useSend(form); const savePdf = useProofFile(); const [changing, setChanging] = useState(false); const result = Form.useWatch('result', form);
  const history = useWorkforce<{ checks: Check[] }>(`lookups/${of.id}/history`, Boolean(k)); const earlier = history.data?.checks.filter((c) => c.id !== k?.id) ?? [];
  const own = of.user_id === board.me; const may = board.mayManage && !own; const lacks = Boolean(k && item && item.kind !== 'date' && k.pages.length < item.pagesNeeded);
  const open = of.state === 'hr_review'; const deciding = may && (open || changing); const again = ['not_checked', 'not_found', 'expired', 'expires_soon'].includes(of.state);
  const checkWords = !k ? 'Check now' : item?.kind === 'date' ? 'Change date' : 'Check again';
  const main = deciding ? 'decide' : of.state === 'missing_evidence' && lacks ? 'proof' : again ? 'check' : null;
  const save = async () => {
    let v; try { v = await form.validateFields(); } catch { return; }
    await send(async () => { await api(`/api/workforce/lookups/${of.id}/decision`, { json: { result: v.result, note: v.note.trim() } }); void message.success('Decision saved'); setChanging(false); form.resetFields(); onDecided(); });
  };
  const more = [
    ...(may && lacks && main !== 'proof' ? [{ key: 'proof', label: 'Add proof', onClick: onProof }] : []), ...(may && main !== 'check' ? [{ key: 'check', label: checkWords, onClick: onCheck }] : []),
    ...(may && k?.state === 'hr_review' && k.decision && !changing ? [{ key: 'change', label: 'Change decision', onClick: () => setChanging(true) }] : []), ...(inPdf(of) ? [{ key: 'pdf', label: 'Save all as PDF', onClick: () => savePdf(of.user_id) }] : []),
  ];
  return (
    <Drawer open title={of.name} size={640} rootClassName="ss-form-drawer" onClose={onClose}
      footer={<div className="l-mid l-flex l-g8"><MoreActions items={more} /><span className="l-grow" /><Button onClick={changing ? () => { setChanging(false); form.resetFields(); } : onClose}>{deciding ? 'Cancel' : 'Close'}</Button>
        {main === 'decide' && <Button type="primary" loading={busy} onClick={() => void save()}>Save decision</Button>}{main === 'proof' && <Button type="primary" onClick={onProof}>Add proof</Button>}{main === 'check' && may && <Button type="primary" onClick={onCheck}>{checkWords}</Button>}</div>}>
      <p><StateTag state={of.state} /></p>
      {own && board.mayManage && (open || main !== null) && <Notice of={[{ tone: 'info', title: 'Someone else has to check yours.' }]} />}
      <Facts items={[['Staff member', <Link to={`/workforce/staff/${of.user_id}`}>{name}</Link>], item && item.label !== of.name && !item.askName ? ['Credential', item.label] : null, of.number ? [numberName(item), of.number] : null, of.expires_on ? ['Expires', formatDate(of.expires_on)] : null, of.done_on ? ['Date it was done', formatDate(of.done_on)] : null, ...(k ? checkedBy(k) : [])]} />
      {k && k.pages.length > 0 && <Section title="Saved pages"><SavedPages pages={k.pages} /></Section>}
      {deciding && (
        <Section title={`Can ${first} do this work?`}>
          <Form form={form} layout="vertical">
            <Form.Item name="result" rules={[{ required: true, message: 'Choose an answer.' }]} extra={result && (result === 'yes' ? 'The hold is lifted.' : `${first} stays on hold for this work.`)}><Choose label={`Can ${first} do this work?`} options={[{ value: 'yes', label: 'Yes, they can work' }, { value: 'no', label: 'No, they can’t' }]} /></Form.Item>
            <Form.Item name="note" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          </Form>
        </Section>
      )}
      {history.error ? <Section title="Earlier checks"><Nothing title="Could not load earlier checks" action={<Button onClick={() => void history.refetch()}>Try again</Button>}>{failure(history.error)}</Nothing></Section> : earlier.length > 0 && (
        <Section title="Earlier checks" count={earlier.length}>
          <Folds>{earlier.map((c) => (
            <Fold key={c.id} title={formatDate(c.at)} summary={STATES[stateThen(c)].label}>
              <Facts items={[['Status', <StateTag state={stateThen(c)} />], c.number ? [numberName(item), c.number] : null, c.expires_on ? ['Expires', formatDate(c.expires_on)] : null, c.done_on ? ['Date it was done', formatDate(c.done_on)] : null, ...checkedBy(c)]} />
              {c.pages.length > 0 && <SavedPages pages={c.pages} />}
            </Fold>
          ))}</Folds>
        </Section>
      )}
    </Drawer>
  );
}
