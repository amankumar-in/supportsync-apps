// The same access for several documents at once. What could not be shared is named with its reason.
import { App, Modal, Select } from 'antd';
import { useState } from 'react';
import { UserInput } from '../../../platform/FieldInput';
import { act, errorText, type DocumentRow, type Level } from '../api';
import { count, useOverview, useRefreshDocuments } from './data';
import { FILE_LEVELS } from './levels';

type Who = 'user' | 'role' | 'team' | 'agency';
export function ShareMany({ docs, onClose }: { docs: DocumentRow[]; onClose: (done: boolean) => void }) {
  const { message } = App.useApp();
  const overview = useOverview();
  const refresh = useRefreshDocuments();
  const [who, setWho] = useState<Who>('user');
  const [whoId, setWhoId] = useState<string | undefined>(undefined);
  const [level, setLevel] = useState<Level>('viewer');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Array<{ id: string; message: string }>>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const choices = who === 'role' ? overview.data?.roles ?? [] : overview.data?.teams ?? [];
  const share = async () => {
    setBusy(true); setProblem(null);
    try {
      const { results } = await act<{ results: Array<{ id: string; ok: boolean; message?: string }> }>('share_documents', { document_ids: docs.map((d) => d.id), who_type: who, who_id: who === 'agency' ? '' : whoId, level });
      const not = results.filter((r) => !r.ok).map((r) => ({ id: r.id, message: r.message ?? 'Not allowed' }));
      await refresh();
      if (results.length > not.length) void message.success(`${count(results.length - not.length, 'document')} shared`);
      if (not.length) setFailed(not); else onClose(true);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={`Share ${count(docs.length, 'document')}`} okText="Share" onOk={() => void share()} okButtonProps={{ disabled: failed.length > 0 || (who !== 'agency' && !whoId) }} confirmLoading={busy} onCancel={() => onClose(false)} destroyOnHidden>
      <div className="l-grid l-g12">
        {problem && <p className="dx-problem" role="alert">{problem}</p>}
        <label className="l-grid l-g4 l-mb12">Share with<Select value={who} onChange={(v) => { setWho(v); setWhoId(undefined); }} options={[{ value: 'user', label: 'Person' }, { value: 'role', label: 'Role' }, { value: 'team', label: 'Team' }, { value: 'agency', label: 'Everyone' }]} /></label>
        {who === 'user' && <label className="l-grid l-g4 l-mb12">Person<UserInput value={whoId} onChange={(v) => setWhoId(v as string | undefined)} placeholder="Name" /></label>}
        {(who === 'role' || who === 'team') && <label className="l-grid l-g4 l-mb12">{who === 'role' ? 'Role' : 'Team'}<Select value={whoId} onChange={setWhoId} placeholder="Select" options={choices.map((c) => ({ value: c.id, label: c.name }))} showSearch={choices.length > 7 ? { optionFilterProp: 'label' } : false} /></label>}
        <label className="l-grid l-g4 l-mb12">Access<Select value={level} onChange={setLevel} options={FILE_LEVELS} /></label>
        {failed.length > 0 && <div role="alert"><b>{count(failed.length, 'document')} not shared</b><ul className="dx-failed">{failed.map((f) => <li key={f.id}>{docs.find((d) => d.id === f.id)?.name}: {f.message}</li>)}</ul></div>}
      </div>
    </Modal>
  );
}
