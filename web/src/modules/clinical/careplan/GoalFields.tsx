// The fields of a goal (with its objectives and interventions) or of a single intervention, inside a form. The library, the plan templates and the
// page where a plan is started all use them.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Form, Input, InputNumber, Typography } from 'antd';
import { ListWords, PicklistInput } from '../../../platform/FieldInput';

export interface GoalDraft { title?: string | null; text: string; domain: string; problem?: string | null; measurable?: string | null; target_days?: number | null; objectives: Array<{ text: string; days?: number | null }>; interventions: Array<{ description: string; responsible_type?: string | null; frequency?: string | null; /** Days until it is due: an action of staff with a date becomes a task at approval. */ days?: number | null }>; core_services: string[] }
/** Takes the empty rows of the form away. */
export const cleanGoal = (v: Partial<GoalDraft>): GoalDraft => ({ title: v.title?.trim() || null, text: (v.text ?? '').trim(), domain: v.domain ?? 'other', problem: v.problem?.trim() || null, measurable: v.measurable?.trim() || null, target_days: v.target_days ?? null, objectives: (v.objectives ?? []).filter((o) => o?.text?.trim()).map((o) => ({ text: o.text.trim(), days: o.days ?? null })), interventions: (v.interventions ?? []).filter((a) => a?.description?.trim()).map((a) => ({ description: a.description.trim(), responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency?.trim() || null, days: a.days ?? null })), core_services: v.core_services ?? [] });

export function GoalFields({ kind }: { kind: 'goal' | 'intervention' }) {
  return (
    <>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="domain" label="Care domain"><PicklistInput picklist="care_domain" /></Form.Item>
        {kind === 'goal' && <Form.Item name="problem" label="Problem"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
        <Form.Item name="text" label={kind === 'goal' ? 'Goal text' : 'Action text'} rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        {kind === 'goal' ? (
          <>
            <div className="clp-form-grid">
              <Form.Item name="measurable" label="Measure"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
              <Form.Item name="target_days" label="Target days"><InputNumber min={0} max={3650} className="ss-full" /></Form.Item>
            </div>
            <Form.Item name="core_services" label="ECM core services"><PicklistInput picklist="ecm_core_service" multiple /></Form.Item>
            <Typography.Title level={5} className="clp-form-title">Objectives</Typography.Title>
            <Form.List name="objectives">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field) => (
                    <div key={field.key} className="clp-inline-row">
                      <Form.Item name={[field.name, 'text']} className="l-grow l-min0" rules={[{ required: true, whitespace: true, message: 'Objective is required.' }]}><Input aria-label="Objective" placeholder="Objective" /></Form.Item>
                      <Form.Item name={[field.name, 'days']}><InputNumber min={1} max={3650} aria-label="Days until due" placeholder="Days" /></Form.Item>
                      <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove objective" onClick={() => remove(field.name)} />
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({})}>Add objective</Button>
                </div>
              )}
            </Form.List>
            <Typography.Title level={5} className="clp-form-title">Actions</Typography.Title>
            <Form.List name="interventions">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field, index) => (
                    <div key={field.key} className="clp-list-card">
                      <div className="clp-list-card-head"><Typography.Text strong>Action {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove</Button></div>
                      <Form.Item name={[field.name, 'description']} label="Action" rules={[{ required: true, whitespace: true, message: 'Action is required.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
                      <div className="clp-form-grid">
                        <Form.Item name={[field.name, 'responsible_type']} label="Responsible party" initialValue="staff"><PicklistInput picklist="responsible_type" /></Form.Item>
                        <Form.Item name={[field.name, 'frequency']} label="Frequency"><ListWords picklist="action_frequency" /></Form.Item>
                        <Form.Item name={[field.name, 'days']} label="Due in days"><InputNumber min={0} max={3650} className="ss-full" /></Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({ responsible_type: 'staff' })}>Add action</Button>
                </div>
              )}
            </Form.List>
          </>
        ) : (
          <div className="clp-form-grid">
            <Form.Item name="responsible_type" label="Responsible party"><PicklistInput picklist="responsible_type" /></Form.Item>
            <Form.Item name="frequency" label="Frequency"><ListWords picklist="action_frequency" /></Form.Item>
          </div>
        )}
    </>
  );
}
