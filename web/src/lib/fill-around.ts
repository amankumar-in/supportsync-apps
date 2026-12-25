// A page whose form fills itself again when its record is read anew (somebody saved something, another panel changed it) keeps what
// this person typed and has not saved: only fields they have not touched take the new value.
import type { FormInstance } from 'antd';

const shown = new WeakMap<object, string>();
/** `of`: the record that is shown. When the page goes to another one, nothing of the first stays. */
export function fillAround<T extends object>(form: FormInstance<T>, values: { [K in keyof T]?: unknown }, of = '') {
  if (shown.has(form) && shown.get(form) !== of) savedNow(form);
  shown.set(form, of);
  const fresh = Object.fromEntries(Object.entries(values).filter(([key]) => !form.isFieldTouched(key as never)));
  form.setFieldsValue(fresh as never);
  // Ant counts a value that code puts in as touched. Here only what a person did counts.
  form.setFields(Object.keys(fresh).map((name) => ({ name: name as never, touched: false })));
}
/** Put in by a step of the page, not typed, and still to be saved: counts as typed. */
export const typedIn = <T extends object>(form: FormInstance<T>, values: Record<string, unknown>) => form.setFields(Object.entries(values).map(([name, value]) => ({ name: name as never, value: value as never, touched: true })));
/** After saving: the record is what counts again. */
export const savedNow = <T extends object>(form: FormInstance<T>) => form.setFields(Object.keys(form.getFieldsValue(true) as object).map((name) => ({ name: name as never, touched: false })));
