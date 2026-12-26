// Scan card: take the photos, check what was read, save. Opened from Coverage, check-in, the member list and a task.
import { App, Alert, Button, Modal, Segmented, Spin } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { RecordForm } from '../../platform/RecordForm';
import type { RecordRow } from '../../lib/types';
import { CapturePhotos, type Photos } from './CapturePhotos';
import { act, sendPhotos, type CardKind, type ScanView, type ValueRow } from './data';
import { ReviewCard, type Accepted } from './ReviewCard';

export interface CardResult { memberId: string; coverageId: string | null; checkEligibility: boolean }
interface Props {
  onClose: () => void; onSaved: (result: CardResult) => void; kind: CardKind; memberId?: string; coverageId?: string;
  /** A scan already taken (from the member website, or left open): goes straight to the review. */
  scanId?: string; first?: 'camera' | 'file' | null;
}
const words = (e: unknown, other: string) => (e instanceof Error ? e.message : other);

export function ScanCard({ onClose, onSaved, kind: firstKind, memberId, coverageId, scanId, first = null }: Props) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const [kind, setKind] = useState<CardKind>(firstKind);
  const [photos, setPhotos] = useState<Photos>({ front: null, back: null });
  const [scan, setScan] = useState<ScanView | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Accepted>({});
  const [person, setPerson] = useState<string | null>(memberId ?? null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(scanId ? 'reading' : null);
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saved = useRef(false);

  const read = useCallback(async (id: string) => {
    setBusy('reading'); setProblem(null);
    try { const got = await act<ScanView>('read_card', { scan_id: id }); setScan(got); setTarget(got.coverage_id); setAccepted({}); }
    catch (e) { setProblem(words(e, 'The card could not be read.')); }
    finally { setBusy(null); }
  }, []);
  useEffect(() => { if (scanId) void read(scanId); }, [scanId, read]);

  const start = async () => {
    if (!photos.front) return;
    setBusy('reading'); setProblem(null);
    try { await read(await sendPhotos({ kind, memberId, coverageId, front: photos.front, back: photos.back })); }
    catch (e) { setProblem(words(e, 'The photo could not be sent.')); setBusy(null); }
  };

  const insurance = scan?.kind === 'insurance';
  const currentOf = (row: ValueRow): { value: string | null; label: string | null } => {
    if (!insurance || row.field === 'cin' || row.field === 'mbi') return { value: row.current, label: row.current_label };
    const c = scan?.coverages.find((x) => x.id === target);
    return { value: c?.values[row.field] ?? null, label: c?.values.payer_label ?? null };
  };
  const taken = Object.fromEntries(Object.entries(accepted).filter(([, a]) => a.on && a.value).map(([k, a]) => [k, a.value!]));
  const finish = (result: CardResult) => { saved.current = true; onSaved(result); };

  const save = async (to: string | null = person) => {
    if (!scan) return;
    setBusy('saving'); setProblem(null); setErrors({});
    try {
      if (scan.kind === 'insurance') {
        const { cin, mbi, ...values } = taken;
        const r = await act<{ member_id: string; coverage: RecordRow; check_eligibility: boolean }>('save_insurance_card', { scan_id: scan.id, ...(to && !scan.member ? { member_id: to } : {}), coverage_id: target, values, member_values: { ...(cin ? { cin } : {}), ...(mbi ? { mbi } : {}) } });
        void message.success('Insurance card saved'); finish({ memberId: r.member_id, coverageId: r.coverage.id, checkEligibility: r.check_eligibility });
      } else {
        const r = await act<{ member: RecordRow }>('save_id_card', { scan_id: scan.id, ...(to && !scan.member ? { member_id: to } : {}), values: creating ? {} : taken, expires_on: scan.expires_on });
        void message.success('ID card saved'); finish({ memberId: r.member.id, coverageId: null, checkEligibility: false });
      }
    } catch (e) {
      const named = e instanceof ApiError ? Object.fromEntries(e.fields.map((f) => [f.path.replace(/^(member_)?values\./, ''), f.message])) : {};
      setErrors(named); setProblem(words(e, 'The card could not be saved.'));
    } finally { setBusy(null); }
  };
  const drop = () => modal.confirm({
    title: 'Discard this card scan?', content: 'The photos are not saved to the member.', okText: 'Discard', okButtonProps: { danger: true },
    onOk: async () => { try { if (scan) await act('discard_card_scan', { scan_id: scan.id }); onClose(); } catch (e) { void message.error(words(e, 'The scan could not be discarded.')); } },
  });
  const close = () => { if (!saved.current && scan && !scanId) drop(); else if (photos.front && !scan) modal.confirm({ title: 'Discard the photos?', okText: 'Discard', onOk: onClose }); else onClose(); };

  const chooseMember = Boolean(scan && !scan.member);
  const footer = !scan
    ? [<Button key="c" onClick={close}>Cancel</Button>, <Button key="r" type="primary" loading={busy === 'reading'} disabled={!photos.front} onClick={() => void start()}>Read card</Button>]
    : scan.status !== 'open' ? [<Button key="c" onClick={onClose}>Close</Button>]
      : [<Button key="d" danger onClick={drop}>Discard</Button>,
        ...(chooseMember && scan.kind === 'id' && can('member.create') ? [<Button key="n" onClick={() => setCreating(true)}>New member</Button>] : []),
        <Button key="s" type="primary" loading={busy === 'saving'} disabled={!scan.can_save || (chooseMember && !person)} onClick={() => void save()}>{scan.kind === 'insurance' ? 'Save insurance card' : 'Save ID card'}</Button>];

  return (
    <>
      <Modal open={!creating} title={scan ? (scan.kind === 'insurance' ? 'Review insurance card' : 'Review ID card') : 'Scan insurance or ID card'} width={scan ? 980 : 760} onCancel={close} footer={footer} mask={{ closable: false }} className="cs-modal">
        {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
        {!scan && busy !== 'reading' && !scanId && (
          <>
            {!memberId && <Segmented className="ss-gap-bottom" value={kind} onChange={(v) => setKind(v as CardKind)} options={[{ value: 'id', label: 'ID card' }, { value: 'insurance', label: 'Insurance card' }]} />}
            <CapturePhotos photos={photos} onChange={setPhotos} first={first} />
          </>
        )}
        {!scan && busy === 'reading' && <div className="cs-reading"><Spin /><span>Reading card</span></div>}
        {scan?.status === 'saved' && <Alert type="info" showIcon className="ss-gap-bottom" title="This card scan is already saved." />}
        {scan?.status === 'discarded' && <Alert type="info" showIcon className="ss-gap-bottom" title="This card scan was discarded." />}
        {scan && chooseMember && (
          <div className="cs-people">
            <h4>Member</h4>
            {scan.matches.length === 0 ? <p>No member on file matches this card.</p> : (
              <div className="l-flex l-wrap l-g8" role="radiogroup" aria-label="Member">{scan.matches.map((m) => <Button key={m.id} role="radio" aria-checked={person === m.id} type={person === m.id ? 'primary' : 'default'} onClick={() => setPerson(person === m.id ? null : m.id)}>{m.name} · {m.reasons.join(', ')}</Button>)}</div>
            )}
          </div>
        )}
        {scan && <ReviewCard scan={scan} coverageId={target} onCoverage={setTarget} accepted={accepted} errors={errors} currentOf={currentOf} onAccept={(field, next) => { setAccepted((a) => ({ ...a, [field]: next })); setErrors((x) => ({ ...x, [field]: '' })); }} />}
      </Modal>
      {scan && creating && <RecordForm object="member" open onClose={() => setCreating(false)} defaults={taken} onSaved={(m) => void save(m.id)} />}
    </>
  );
}
