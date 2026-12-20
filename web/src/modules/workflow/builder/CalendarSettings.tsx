// The agency's business-day calendar and workflow settings. These apply to every workflow, not just this one:
// which days are working days, the holidays skipped when a deadline is counted in business days, who may
// override a step, and the usual reminders.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Col, Empty, Form, Input, InputNumber, List, Row, Select, Skeleton, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DateInput } from '../../../platform/FieldInput';
import { errorText, useEditor, type CalendarSettings } from './model';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function CalendarSettingsPanel() {
  const { options } = useEditor();
  const { message } = App.useApp();
  const client = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['workflow', 'calendar'], queryFn: () => api<CalendarSettings>('/api/workflow/calendar') });
  const [workweek, setWorkweek] = useState<number[]>([1, 2, 3, 4, 5]);
  const [holidays, setHolidays] = useState<Array<{ date: string; name: string }>>([]);
  const [settings, setSettings] = useState<CalendarSettings['settings']>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newDate, setNewDate] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  useEffect(() => { if (data) { setWorkweek(data.workweek); setHolidays(data.ownHolidays ?? []); setSettings(data.settings ?? {}); setDirty(false); } }, [data]);

  if (isLoading) return <Skeleton active />;
  if (error || !data) return <Empty description={errorText(error, 'Could not load the calendar.')}><Button onClick={() => void refetch()}>Try again</Button></Empty>;
  const touch = () => setDirty(true);
  const addHoliday = () => {
    if (!newDate || !newName.trim()) { message.error('Choose the date and give the holiday a name.'); return; }
    if (holidays.some((h) => h.date === newDate)) { message.error('That date is already on the list.'); return; }
    setHolidays([...holidays, { date: newDate, name: newName.trim() }].sort((a, b) => a.date.localeCompare(b.date)));
    setNewDate(null); setNewName(''); touch();
  };
  const save = async () => {
    if (!workweek.length) { message.error('Choose at least one working day.'); return; }
    setBusy(true);
    try {
      await api('/api/workflow/calendar', { method: 'PUT', json: { workweek: [...workweek].sort(), holidays, settings: { overrideRoles: settings.overrideRoles ?? [], defaultReminderDays: settings.defaultReminderDays ?? [], escalateAfterDays: settings.escalateAfterDays ?? 1 } } });
      message.success('Calendar and settings saved');
      await client.invalidateQueries({ queryKey: ['workflow', 'calendar'] });
    } catch (e) { message.error(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const shared = (data.holidays ?? []).filter((h) => !holidays.some((own) => own.date === h.date) && !(data.ownHolidays ?? []).some((own) => own.date === h.date));
  return (
    <>
      <Alert type="info" showIcon className="ss-gap-bottom" title="These settings belong to your agency and apply to every workflow" description="They take effect straight away; they are not part of a draft." action={<Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save</Button>} />
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card title="Working days and holidays">
            {!data.holidayListSetUp && !holidays.length && <Alert type="warning" showIcon className="ss-gap-bottom" title="No holiday list set: only weekends are skipped" description="Deadlines counted in business days say so on each case until holidays are added." />}
            <Form layout="vertical">
              <Form.Item label="Working days"><Checkbox.Group value={workweek} onChange={(values) => { setWorkweek(values as number[]); touch(); }} options={DAYS.map((label, value) => ({ value, label }))} /></Form.Item>
              <Form.Item label="Add a holiday">
                <div className="wfb-inline">
                  <span className="wfb-holiday-date"><DateInput value={newDate ?? undefined} onChange={setNewDate} /></span>
                  <Input className="wfb-grow" placeholder="Name, for example Thanksgiving" aria-label="Holiday name" value={newName} onChange={(e) => setNewName(e.target.value)} onPressEnter={addHoliday} maxLength={120} />
                  <Button icon={<PlusOutlined />} onClick={addHoliday}>Add</Button>
                </div>
              </Form.Item>
            </Form>
            <List size="small" dataSource={holidays} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No holidays added here yet." /> }}
              renderItem={(h) => <List.Item actions={[<Button key="d" type="text" danger size="small" icon={<DeleteOutlined />} aria-label={`Remove ${h.name}`} onClick={() => { setHolidays(holidays.filter((x) => x.date !== h.date)); touch(); }} />]}><span><strong>{formatDate(h.date)}</strong> · {h.name}</span></List.Item>} />
            {shared.length > 0 && (
              <>
                <Typography.Paragraph type="secondary" className="ss-gap-top">Also skipped, from the Holidays list in Scheduling:</Typography.Paragraph>
                <div className="wfb-chips">{shared.map((h) => <Tag key={h.date}>{formatDate(h.date)} · {h.name}</Tag>)}</div>
              </>
            )}
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="Overrides, reminders and escalation">
            <Form layout="vertical">
              <Form.Item label="Roles that may override a step" extra="Skip a step with a reason, reopen it, change its due date, or start a case in the middle. The supervisor named on a case can always do this for that case.">
                <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} value={settings.overrideRoles ?? []} onChange={(overrideRoles) => { setSettings({ ...settings, overrideRoles }); touch(); }} options={(options?.roles ?? []).map((r) => ({ value: r.key, label: r.name }))} />
              </Form.Item>
              <Form.Item label="Usual reminders: days before a step is due" extra="Used when a step does not set its own. Type a number and press Enter.">
                <Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ' ']} value={(settings.defaultReminderDays ?? []).map(String)} onChange={(values: string[]) => { setSettings({ ...settings, defaultReminderDays: [...new Set(values.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 365))].sort((a, b) => b - a) }); touch(); }} />
              </Form.Item>
              <Form.Item label="Tell the supervisor when a step is this many days late" extra="An agency setting, not a plan rule. Steps can set their own. Unconfirmed deadlines are never escalated.">
                <InputNumber min={0} max={365} value={settings.escalateAfterDays ?? 1} onChange={(value) => { setSettings({ ...settings, escalateAfterDays: value ?? 1 }); touch(); }} />
              </Form.Item>
            </Form>
          </Card>
        </Col>
      </Row>
    </>
  );
}
