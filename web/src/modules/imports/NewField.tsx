// A field for a column that has none yet, added without leaving the mapping. Precedents: HubSpot import (Create a new property) and Salesforce Setup.
import { useQuery } from '@tanstack/react-query';
import { Alert } from 'antd';
import { act } from '../cards/data';
import { FieldDrawer } from '../setup/FieldDrawer';
import type { Answers, FieldsData } from '../setup/field-model';
import { errorText } from './data';

export interface NewFor { column: string; samples: string[] }
/** A heading as a label: “housing_status” and “HOUSING STATUS” both read “Housing status”. */
const labelOf = (column: string) => { const words = column.replace(/[_\s]+/g, ' ').trim(); const plain = /[a-z]/.test(words) && /[A-Z]/.test(words.slice(1)) && !column.includes('_') ? words : words.toLowerCase(); return (plain.charAt(0).toUpperCase() + plain.slice(1)).slice(0, 80); };
const all = (samples: string[], like: RegExp) => samples.length > 0 && samples.every((s) => like.test(s.trim()));
const typeOf = (samples: string[]): Answers['type'] => (all(samples, /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/) ? 'date' : all(samples, /^[^@\s]+@[^@\s]+\.\w+$/) ? 'email' : all(samples, /^\$\s?-?[\d,]+(\.\d+)?$/) ? 'currency' : all(samples, /^(yes|no|true|false|y|n)$/i) ? 'boolean' : all(samples, /^-?(0|[1-9]\d{0,8})(\.\d+)?$/) ? 'number' : 'text');

export function NewField({ object, from, onClose, onAdded }: { object: string; from: NewFor; onClose: () => void; onAdded: (key: string) => Promise<unknown> }) {
  const { data, error } = useQuery({ queryKey: ['record-fields', object], queryFn: () => act<FieldsData>('get_record_fields', { object }) });
  if (error) return <Alert type="error" showIcon className="ss-gap-bottom" title={errorText(error)} />; if (!data) return null;
  return <FieldDrawer data={data} field={null} start={{ label: labelOf(from.column), type: typeOf(from.samples) }} onClose={onClose} onSaved={async (key) => { if (key) await onAdded(key); }} />;
}
