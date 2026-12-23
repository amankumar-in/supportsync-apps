// Which values of the clinical pick lists come first, for one person or for the agency (CLIN-065). Precedent: the favorites of
// Epic's pick lists. The order is the order they were selected in.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Form, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Choose, searchBox } from '../../../ui/Choose';
import { Nothing } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';

interface PickList { key: string; label: string; options: Array<{ value: string; label: string }>; mine: string[]; agency: string[] }

export function FavoritePicks({ onClose }: { onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient();
  const q = useQuery({ queryKey: ['clinical-picks'], queryFn: () => act<{ lists: PickList[] }>('list_clinical_picks', {}) });
  const [key, setKey] = useState<string>('clinical_intervention'); const [scope, setScope] = useState<'me' | 'agency'>('me');
  const [changed, setChanged] = useState<string[] | null>(null); const [busy, setBusy] = useState(false);
  const list = q.data?.lists.find((l) => l.key === key); const values = changed ?? (scope === 'me' ? list?.mine : list?.agency) ?? [];
  const save = async () => {
    setBusy(true);
    try { await act('set_pick_favorites', { list: key, values, scope }); await client.invalidateQueries({ queryKey: ['clinical-picks'] }); void message.success('Favorites saved'); setChanged(null); onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Favorite picks" okText="Save favorites" okButtonProps={{ disabled: !list }} confirmLoading={busy} onCancel={onClose} onOk={() => void save()} destroyOnHidden>
      {q.error ? <Nothing title={errorText(q.error)} /> : !q.data ? <Skeleton active /> : (
        <Form layout="vertical">
          <Form.Item label="Pick list" required><Select value={key} onChange={(v) => { setKey(v); setChanged(null); }} options={q.data.lists.map((l) => ({ value: l.key, label: l.label }))} /></Form.Item>
          {can('setup.customize') && <Form.Item label="For" required><Choose label="For" value={scope} onChange={(v) => { setScope(v); setChanged(null); }} options={[{ value: 'me', label: 'Me' }, { value: 'agency', label: 'Agency' }]} /></Form.Item>}
          <Form.Item label="Favorites" required><Select mode="multiple" showSearch={searchBox(list?.options.length ?? 0)} value={values} onChange={setChanged} options={(list?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        </Form>
      )}
    </Modal>
  );
}
