import type { FieldDef, FieldType } from '../platform/types.js';

type Extra = Partial<Omit<FieldDef, 'key' | 'label' | 'type'>>;
const make = (type: FieldType) => (key: string, label: string, extra: Extra = {}): FieldDef => ({ key, label, type, ...extra });

export const text = make('text');
export const area = make('textarea');
export const num = make('number');
export const money = make('currency');
export const pct = make('percent');
export const date = make('date');
export const datetime = make('datetime');
export const time = make('time');
export const bool = make('boolean');
export const email = make('email');
export const phone = make('phone');
export const url = make('url');
export const tags = make('tags');
export const json = make('json');
export const user = make('user');
export const pick = (key: string, label: string, picklist: string, extra: Extra = {}): FieldDef => ({ key, label, type: 'picklist', picklist, ...extra });
export const multi = (key: string, label: string, picklist: string, extra: Extra = {}): FieldDef => ({ key, label, type: 'multipicklist', picklist, ...extra });
export const ref = (key: string, label: string, object: string, extra: Extra = {}): FieldDef => ({ key, label, type: 'lookup', ref: object, ...extra });

/** Street address fields with a prefix, e.g. address("mailing") gives mailing_street, mailing_city... */
export const address = (prefix = ''): FieldDef[] => {
  const p = prefix ? `${prefix}_` : '';
  return [
    text(`${p}street`, 'Street'),
    text(`${p}unit`, 'Apartment or unit'),
    text(`${p}city`, 'City'),
    pick(`${p}state`, 'State', 'us_state'),
    text(`${p}zip`, 'ZIP code', { format: 'zip' }),
  ];
};
/** Parts of an address that leave the record while it is confidential. The state and the county stay: programs and plans need them, and they find nobody. */
export const apart = (by: string, fields: FieldDef[]): FieldDef[] => fields.map((f) => (f.key === 'state' ? f : { ...f, apart: by }));
export const addressKeys = (prefix = '') => ['street', 'unit', 'city', 'state', 'zip'].map((k) => (prefix ? `${prefix}_${k}` : k));
