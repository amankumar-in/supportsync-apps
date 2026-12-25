// The views of a report: the list to choose from, and keeping the choices of the filter bar under a name. Precedent: Salesforce list views, saved views in Looker.
import { App, Button, Form, Input, Modal, Select, type SelectProps } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { Choose, searchBox } from '../../ui/Choose';
import { useMeta } from '../../lib/meta';
import type { DashboardFilters, SavedReport } from './api';

/** The filters without what is empty, in one order, so that two sets can be compared and an untouched bar counts as none. */
export const chosen = (f: DashboardFilters): DashboardFilters => Object.fromEntries((['date', 'program', 'payer', 'payerCategory', 'careManager', 'team', 'site', 'scope', 'asks'] as const).map((k) => [k, f[k]] as const).filter(([, v]) => v && (!Array.isArray(v) || v.some(Boolean))));
export const sameFilters = (a: DashboardFilters, b: DashboardFilters) => JSON.stringify(chosen(a)) === JSON.stringify(chosen(b));

export function ViewPicker({ report }: { report: SavedReport }) {
  const navigate = useNavigate(); const { views } = report; if (!views.length) return null;
  const saved = views.filter((v) => v.filtersOnly); const option = (v: (typeof views)[number]) => ({ value: v.id, label: v.label });
  const options: SelectProps<string>['options'] = saved.length ? [{ label: 'Views', options: views.filter((v) => !v.filtersOnly).map(option) }, { label: 'Saved views', options: saved.map(option) }] : views.map(option);
  return <Select className="rp-view" aria-label="View" value={report.id} options={options} showSearch={searchBox(views.length)} popupMatchSelectWidth={false} onChange={(id: string) => navigate(`/reports/${id}`)} />;
}

/** `change`: an own view gets another name or readers; otherwise the filters become a new view. */
export function ViewDialog({ report, filters, change, open, onClose }: { report: SavedReport; filters: DashboardFilters; change?: boolean; open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const navigate = useNavigate(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const save = async (v: { name: string; who?: string }) => {
    setBusy(true);
    try {
      const made = await act<{ id: string }>('save_report_view', { report_id: report.id, view_id: change ? report.id : null, name: v.name, shared: v.who === 'all', filters: chosen(filters) });
      void message.success('View saved'); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); if (!change) navigate(`/reports/${made.id}`);
    } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={change ? 'Name and sharing' : 'Save view'} width={480} okText="Save view" onCancel={onClose} onOk={() => form.submit()} confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: change ? report.name : '', who: change && report.visibility === 'shared' ? 'all' : 'me' }} onFinish={(v) => void save(v)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} autoFocus /></Form.Item>
        {can('reports.build') && <Form.Item name="who" label="Visibility" rules={[{ required: true, message: 'Visibility is required.' }]}><Choose options={[{ value: 'me', label: 'Only me' }, { value: 'all', label: 'Everyone who can open this report' }]} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** Beside the filters once they differ from the view that is open. */
export function SaveView({ report, filters }: { report: SavedReport; filters: DashboardFilters }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  if (report.audience !== 'internal' || report.archived_at || sameFilters(filters, report.preset ?? {}) || (!report.preset && !Object.keys(chosen(filters)).length)) return null;
  const keep = async () => { setBusy(true); try { await act('save_report_view', { report_id: report.id, view_id: report.id, name: report.name, shared: report.visibility === 'shared', filters: chosen(filters) }); void message.success('View saved'); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  return (
    <>
      {report.preset && report.canChange && <Button data-saves loading={busy} onClick={() => void keep()}>Save changes</Button>}
      <Button onClick={() => setOpen(true)}>{report.preset ? 'Save as new view' : 'Save view'}</Button>
      <ViewDialog report={report} filters={filters} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
