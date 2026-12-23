/* eslint-disable no-restricted-imports -- it hands on the whole library; the rule holds in the screens that import it */
// What our screens get when they import from 'antd' (vite.config.ts, `oneForm`): the library as it is, with one form for the whole app.
// 1. Every form has a name of its own. The library builds the id of a field from the form's name and the field's name; without one, a label in a dialog
//    points at the field of the same name on the page behind it, for a click and for a screen reader (WCAG 1.3.1, 3.3.2).
// 2. A message the server gave about a field (`form.setFields`) goes when that field changes. The library clears only the messages of its own rules.
import { Form as Library, type FormInstance, type FormProps } from 'antd';
import { useState, type ReactElement, type ReactNode, type Ref } from 'react';

export * from 'antd';

let made = 0;
const changedAt = (changed: unknown, path: ReadonlyArray<string | number>) => { let at: unknown = changed; for (const key of path) { if (typeof at !== 'object' || at === null || !(key in at)) return false; at = (at as Record<string | number, unknown>)[key]; } return true; };

function OneForm<Values = unknown>({ name, form: given, onValuesChange, ...rest }: FormProps<Values> & { ref?: Ref<FormInstance<Values>> }): ReactElement {
  const [own] = useState(() => `form-${++made}`); const [form] = Library.useForm<Values>(given);
  const changed: FormProps<Values>['onValuesChange'] = (values, all) => {
    // A field with rules of its own is checked right after this, and says again what is still wrong.
    const said = form.getFieldsError().filter((f) => f.errors.length && changedAt(values, f.name)); if (said.length) form.setFields(said.map((f) => ({ name: f.name as never, errors: [] })));
    onValuesChange?.(values, all);
  };
  return <Library<Values> {...(rest as Omit<FormProps<Values>, 'children'>)} name={name ?? own} form={form} onValuesChange={changed}>{rest.children as ReactNode}</Library>;
}
export const Form = Object.assign(OneForm, { Item: Library.Item, List: Library.List, ErrorList: Library.ErrorList, Provider: Library.Provider, useForm: Library.useForm, useFormInstance: Library.useFormInstance, useWatch: Library.useWatch }) as unknown as typeof Library;
