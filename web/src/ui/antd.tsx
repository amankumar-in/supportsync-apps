/* eslint-disable no-restricted-imports -- it hands on the whole library; the rule holds in the screens that import it */
// What our screens get when they import from 'antd' (vite.config.ts, `oneForm`): the library as it is, with one form for the whole app.
// 1. Every form has a name of its own. The library builds the id of a field from the form's name and the field's name; without one, a label in a dialog
//    points at the field of the same name on the page behind it, for a click and for a screen reader (WCAG 1.3.1, 3.3.2).
// 2. A message the server gave about a field (`form.setFields`) goes when that field changes. The library clears only the messages of its own rules.
// 3. A save that is refused for two or more fields lists them above the form, each a way to its field (WCAG 3.3.1; precedent: the error summary of GOV.UK).
// 4. What was filled in is checked when the field is left. A field left empty is only named when the form is saved.
// 5. An amount of money shows its thousands while it is typed, and takes a pasted "$1,234.50".
// 6. A message about an error stays until it is closed.
// 14. A text longer than its field takes is kept whole and not saved (ui/text.tsx).
// 13. A number, date or time that a field does not take stays as typed and is not saved (ui/number.tsx, platform/pickers.tsx).
// 15. A button inside a link is one step for the Tab key: the link takes the focus, the button only shows it.
// 7. An address that names a tab which is not there (an old link, or one this role does not have) opens the first tab instead of an empty page.
import { Refused, refuseInDialog } from './refused';
import { Button as Press, type ButtonProps } from 'antd';
import { Alert as Words, App as Whole, Checkbox as Ticks, Drawer as Side, Form as Library, Input as Text, type InputNumber as Numbers, Modal as Box, Result as Told, Tabs as Strip, type AlertProps, type DrawerProps, type ModalProps, type ResultProps, type TabsProps, type FormInstance, type InputNumberProps, type FormItemProps, type FormProps } from 'antd';
import { waitsForSave } from './required-rule';
import { CheckedNumber } from './number';
import { CheckedText } from './text';
import { FieldProblem } from './field-problem';
import { watchTyped, type Part } from '../lib/typed';
import { PageMessageTitle } from './heading';
import { isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
// 8. A dialog or panel in which something was typed and not saved asks before Escape, the cross or a press beside it closes it. A screen that asks by itself is asked once.

import { SAVED } from '../lib/refresh';

export * from 'antd';

let made = 0;
const changedAt = (changed: unknown, path: ReadonlyArray<string | number>) => { let at: unknown = changed; for (const key of path) { if (typeof at !== 'object' || at === null || !(key in at)) return false; at = (at as Record<string | number, unknown>)[key]; } return true; };

type Name = Array<string | number>; interface Wrong { name: Name; text: string }
const TRIGGERS = ['onChange', 'onBlur'];
const wrongIn = (form: FormInstance): Wrong[] => form.getFieldsError().flatMap((f) => (f.errors[0] ? [{ name: f.name as Name, text: String(f.errors[0]) }] : []));
/** Who listens to a form. Checking all of it, or the server naming its fields, happens through the form itself, wherever the button stands. */
const listeners = new WeakMap<object, Set<() => void>>();
function listenTo(form: FormInstance, refused: () => void): () => void {
  let set = listeners.get(form);
  if (!set) {
    listeners.set(form, set = new Set()); const all = set; const tell = () => window.setTimeout(() => all.forEach((l) => l()), 0); const { validateFields, setFields } = form;
    form.validateFields = ((...ask: unknown[]) => { const answer = (validateFields as (...a: unknown[]) => Promise<unknown>)(...ask); if (!Array.isArray(ask[0]) && typeof ask[0] !== 'string') answer.catch(tell); return answer; }) as typeof validateFields;
    form.setFields = (fields) => { setFields(fields); if (fields.filter((f) => f.errors?.length).length > 1) tell(); };
  }
  set.add(refused); return () => { set.delete(refused); };
}

/** The box of a field, and whether it stands in a part of the page that is folded away. */
const boxOf = (formName: string, name: Name) => document.getElementById([formName, ...name].join('_'));
const folded = (box: Element | null) => Boolean(box?.closest('.ant-collapse-item:not(.ant-collapse-item-active), details:not([open])'));
/** A sentence that does not say which field it is about gets the field's label in front of it. */
function said(formName: string, w: Wrong): string {
  const label = document.querySelector(`label[for="${[formName, ...w.name].join('_')}"]`)?.textContent?.replace(/\s*\((optional|opcional)\)$/i, '').trim();
  return !label || w.text.toLowerCase().includes(label.toLowerCase()) ? w.text : `${label}: ${w.text}`;
}
/** Opens what the field is folded in, then goes to it. */
function goTo(form: FormInstance, formName: string, name: Name) {
  let at = boxOf(formName, name); let opened = false;
  while (at) { if (at.matches('details:not([open])')) { (at as HTMLDetailsElement).open = true; opened = true; } else if (at.matches('.ant-collapse-item:not(.ant-collapse-item-active)')) { at.querySelector<HTMLElement>(':scope > .ant-collapse-header')?.click(); opened = true; } at = at.parentElement; }
  window.setTimeout(() => form.scrollToField(name as never, { block: 'center', focus: true } as never), opened ? 300 : 0);
}

function Summary({ wrong, form, formName }: { wrong: Wrong[]; form: FormInstance; formName: string }) {
  const box = useRef<HTMLElement>(null); const spanish = document.documentElement.lang === 'es';
  useEffect(() => { const t = window.setTimeout(() => { box.current?.scrollIntoView({ block: 'center' }); box.current?.focus({ preventScroll: true }); }, 60); return () => window.clearTimeout(t); }, []);
  return (
    <section ref={box} className="ss-wrong" role="alert" tabIndex={-1}>
      <b>{wrong.length === 1 ? (spanish ? 'Revise 1 respuesta' : '1 field needs attention') : spanish ? `Revise ${wrong.length} respuestas` : `${wrong.length} fields need attention`}</b>
      <ul>{wrong.map((w) => <li key={w.name.join('.')}><button type="button" onClick={() => goTo(form, formName, w.name)}>{said(formName, w)}</button></li>)}</ul>
    </section>
  );
}

function OneForm<Values = unknown>({ name, form: given, onValuesChange, onFieldsChange, onFinishFailed, ...rest }: FormProps<Values> & { ref?: Ref<FormInstance<Values>> }): ReactElement {
  const [own] = useState(() => `form-${++made}`); const [form] = Library.useForm<Values>(given); const [wrong, setWrong] = useState<Wrong[]>([]); const shown = useRef(wrong); const [told, setTold] = useState(0);
  const put = (next: Wrong[]) => { if (JSON.stringify(next) !== JSON.stringify(shown.current)) { shown.current = next; setWrong(next); } };
  const refused = () => { const all = wrongIn(form as FormInstance); const list = all.length > 1 || all.some((w) => folded(boxOf(String(name ?? own), w.name))); put(list ? all : []); if (list) setTold((n) => n + 1); }; const hear = useRef(refused); useEffect(() => { hear.current = refused; });
  useEffect(() => listenTo(form as FormInstance, () => hear.current()), [form]);
  const changed: FormProps<Values>['onValuesChange'] = (values, all) => {
    // A field with rules of its own is checked right after this, and says again what is still wrong.
    const said = form.getFieldsError().filter((f) => f.errors.length && changedAt(values, f.name)); if (said.length) form.setFields(said.map((f) => ({ name: f.name as never, errors: [] })));
    onValuesChange?.(values, all);
  };
  // 8. What was typed stays when the session ends, and stands here again after signing in (lib/typed.ts).
  const heard = useRef(onValuesChange); useEffect(() => { heard.current = onValuesChange; });
  const fill = (parts: Part[]) => { form.setFields(parts.map((p) => ({ name: p.name as never, value: p.value as never, touched: true }))); heard.current?.(Object.fromEntries(parts.filter((p) => p.name.length === 1).map((p) => [p.name[0], p.value])) as never, form.getFieldsValue(true) as Values); };
  const [back, setBack] = useState<Part[] | null>(null);
  useEffect(() => {
    const names = () => form.getFieldsError().map((f) => f.name as Part['name']); const text = (name: Part['name']) => name.join('.');
    return watchTyped({ id: 'form', read: () => names().filter((n) => form.isFieldTouched(n as never)).map((n) => ({ name: n, value: form.getFieldValue(n as never) as unknown })) },
      (id, parts) => { const here = new Set(names().map(text)); return id === 'form' && here.size > 0 && parts.filter((p) => here.has(text(p.name))).length >= parts.length / 2; },
      (parts) => { setBack(parts.map((p) => ({ name: p.name, value: form.getFieldValue(p.name as never) as unknown }))); fill(parts); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fill` works on the form alone.
  }, [form]);
  const { children, ...props } = rest as Omit<FormProps<Values>, 'children'> & { children?: ReactNode };
  // A form that is closed to this person from the start reads as values, not as locked boxes (app.css). One that is only held while it saves stays as it is.
  const closed = useRef(Boolean(props.disabled)); const read = closed.current && Boolean(props.disabled);
  // No field says "(optional)": one that is missing is named when the form is saved.
  const mark = props.requiredMark === 'optional' ? false : props.requiredMark;
  return (
    <Library<Values> validateTrigger={TRIGGERS} {...props} requiredMark={mark} className={read ? `${props.className ?? ''} ss-form-read`.trim() : props.className} name={name ?? own} form={form} onValuesChange={changed}
      onFieldsChange={(some, all) => { if (shown.current.length) put(wrongIn(form as FormInstance)); onFieldsChange?.(some, all); }}
      onFinishFailed={(e) => { hear.current(); onFinishFailed?.(e); }}>
      {wrong.length > 0 && <Summary key={told} wrong={wrong} form={form as FormInstance} formName={String(name ?? own)} />}
      {back && <p className="ss-kept" role="status"><span>{document.documentElement.lang === 'es' ? 'Se recuperó lo que había escrito.' : 'Your unsaved changes were restored.'}</span><button type="button" onClick={() => { fill(back); setBack(null); }}>{document.documentElement.lang === 'es' ? 'Borrar' : 'Clear'}</button></p>}
      {children}
    </Library>
  );
}
/** "Required" waits for the save, or for a value that is taken out again; every other rule also speaks when the field is left.
 *  13. A field with a number box or a picker in it also refuses what the box says it did not take, when it is left and when the form is saved. */
function OneItem<Values = unknown>({ rules, ...rest }: FormItemProps<Values>) {
  const boxes = useRef(new Map<string, string | null>()); const counted = useRef(false); const [counts, setCounts] = useState(false); const [holds, setHolds] = useState(false);
  const report = useCallback((id: string, problem: string | null | undefined) => { const tell = () => setHolds([...boxes.current.values()].some(Boolean)); if (problem === undefined) { boxes.current.delete(id); tell(); } else { boxes.current.set(id, problem); if (!counted.current) { counted.current = true; setCounts(true); } tell(); } }, []);
  const own = rules?.map((r) => (typeof r === 'object' && r.required && !r.validateTrigger && !rest.validateTrigger ? (waitsForSave(r as never) as typeof r) : r));
  const named = rest.name !== undefined;
  // What a box holds and does not take has its own reason. "is required" beside it would be a second one, and wrong.
  const allowed = { validateTrigger: 'onBlur', validator: () => { const wrong = [...boxes.current.values()].find(Boolean); return wrong ? Promise.reject(new Error(wrong)) : Promise.resolve(); } };
  const item = <Library.Item<Values> {...rest} {...(holds && own?.some((x) => typeof x === 'object' && x.required) ? { required: true } : {})} rules={named && counts ? [...(holds ? [] : own ?? []), allowed] : own} />;
  return named ? <FieldProblem.Provider value={report}>{item}</FieldProblem.Provider> : item;
}
const Item = Object.assign(OneItem, { useStatus: Library.Item.useStatus }) as unknown as typeof Library.Item;
export const Form = Object.assign(OneForm, { Item, List: Library.List, ErrorList: Library.ErrorList, Provider: Library.Provider, useForm: Library.useForm, useFormInstance: Library.useFormInstance, useWatch: Library.useWatch }) as unknown as typeof Library;

/** 6. What went wrong stays on the page until the person has closed it: it goes to the line under the top bar (ui/Notices.tsx), each sentence once. What went well passes by itself. */
/** Questions and messages asked in a window, so that none stays open when the screens that asked are gone. */
const asked = new Set<{ destroy: () => void }>();
export const closeAsked = () => { for (const one of asked) one.destroy(); asked.clear(); };
function useOneApp(): ReturnType<typeof Whole.useApp> {
  const app = Whole.useApp(); const { message, modal, notification } = app;
  return useMemo(() => {
    const error = ((said: unknown, ...rest: unknown[]) => {
      const content = typeof said === 'object' && said !== null && 'content' in said ? (said as { content: ReactNode }).content : (said as ReactNode); if (isValidElement(content) && rest.length) return (message.error as (...a: unknown[]) => unknown)(said, ...rest);
      const key = typeof said === 'object' && said !== null && 'key' in said && (said as { key?: string }).key ? String((said as { key?: string }).key) : `error-${String(typeof content === 'string' ? content : '')}`;
      const line = () => notification.error({ key, title: content, duration: 0, role: 'alert' });
      const inside = refuseInDialog(key, content, line); if (!inside) line();
      return Object.assign(() => { inside?.(); notification.destroy(key); }, { then: (done?: (v: boolean) => unknown) => Promise.resolve(true).then(done) });
    }) as unknown as typeof message.error;
    // Enter never deletes: the button that cannot be taken back is not the one in focus.
    // The person has just said that it may go, so a screen that asks the same does not ask again.
    const confirm: typeof modal.confirm = (config) => { if (!letGo) return modal.confirm(config.okButtonProps?.danger && !config.autoFocusButton ? { ...config, autoFocusButton: 'cancel' } : config); void config.onOk?.(); return Object.assign(Promise.resolve(true), { destroy: () => undefined, update: () => undefined }) as unknown as ReturnType<typeof modal.confirm>; };
    const tracked = <F extends (...a: never[]) => { destroy: () => void }>(open: F) => ((...a: Parameters<F>) => { const made = open(...a); asked.add(made); return made; }) as F;
    return { ...app, message: { ...message, error }, modal: { ...modal, confirm: tracked(confirm), info: tracked(modal.info), success: tracked(modal.success), warning: tracked(modal.warning), error: tracked(modal.error) } };
  }, [app, message, modal, notification]);
}
export const App = Object.assign(({ children, ...props }: Parameters<typeof Whole>[0]) => <Whole {...props}>{children}<Refused /></Whole>, { useApp: useOneApp }) as unknown as typeof Whole;

/** 5. and 13. Every number box is ui/number.tsx: money shows its thousands, and nothing typed is moved into a range or rounded. */
const OneNumber = <T extends string | number = string | number>(props: InputNumberProps<T>): ReactElement => <CheckedNumber<T> {...props} box={Text} />;
export const InputNumber = OneNumber as unknown as typeof Numbers;

/** 14. Every text box is ui/text.tsx: a paste is never cut at the limit. */
const counted = (box: unknown) => { const One = (props: Record<string, unknown>) => <CheckedText {...props} box={box as never} />; return One; };
/** 15. A text box that sizes itself never stands lower than its fewest lines: the measuring now and then runs before the box has its width and leaves it one line high. Its floor is said in lines (`data-least`, styles/app.css). */
const least = (props: Record<string, unknown>) => { const size = props.autoSize; const rows = typeof size === 'object' && size ? (size as { minRows?: number }).minRows : undefined; return rows && rows > 1 ? { 'data-least': Math.min(rows, 10) } : {}; };
const sized = (box: unknown) => { const One = (props: Record<string, unknown>) => <CheckedText {...props} {...least(props)} box={box as never} />; return One; };
export const Input = Object.assign(counted(Text), Text, { TextArea: sized(Text.TextArea), Search: counted(Text.Search) }) as unknown as typeof Text;

/** 9. A message that fills a page has a heading like any page. */
const OneResult = ({ title, ...rest }: ResultProps): ReactElement => <Told {...rest} title={title ? <PageMessageTitle>{title}</PageMessageTitle> : undefined} />;
export const Result = Object.assign(OneResult, { PRESENTED_IMAGE_403: Told.PRESENTED_IMAGE_403, PRESENTED_IMAGE_404: Told.PRESENTED_IMAGE_404, PRESENTED_IMAGE_500: Told.PRESENTED_IMAGE_500 }) as unknown as typeof Told;

/** 10. The field around a group of checkboxes calls it required, which a group cannot carry (ARIA 1.2); the label says it. */
type GroupProps = Parameters<typeof Ticks.Group>[0];
const OneGroup = ({ 'aria-required': _, ...rest }: GroupProps & { 'aria-required'?: unknown }): ReactElement => <Ticks.Group {...(rest as GroupProps)} />;
export const Checkbox = Object.assign((props: Parameters<typeof Ticks>[0]) => <Ticks {...props} />, { Group: OneGroup }) as unknown as typeof Ticks;

// 11. Beside the tabs stands the button for those that do not fit, and a list of tabs may hold nothing but tabs (ARIA 1.2): the row of tabs itself is the list.
function OneTabs(props: TabsProps): ReactElement {
  const strip = useRef<{ nativeElement: unknown }>(null); const way = props.tabPlacement === 'start' || props.tabPlacement === 'end' ? 'vertical' : 'horizontal';
  useEffect(() => {
    const at = strip.current?.nativeElement; const nav = at instanceof HTMLElement ? at.querySelector<HTMLElement>(':scope > .ant-tabs-nav') : null; const row = nav?.querySelector<HTMLElement>('.ant-tabs-nav-list'); if (!nav || !row) return;
    for (const name of ['aria-label', 'aria-labelledby']) { const said = nav.getAttribute(name); if (said) { row.setAttribute(name, said); nav.removeAttribute(name); } }
    nav.removeAttribute('role'); nav.removeAttribute('aria-orientation'); row.setAttribute('role', 'tablist'); row.setAttribute('aria-orientation', way);
  });
  return <Strip {...props} ref={strip as never} {...(props.activeKey !== undefined && props.items?.length && !props.items.some((i) => i.key === props.activeKey) ? { activeKey: props.items[0]!.key } : {})} />;
}
export const Tabs = Object.assign(OneTabs, { TabPane: Strip.TabPane }) as typeof Strip;

/** 8. Whether something was typed here since the last save. Fields that only search count for nothing. */
let letGo = false;
// A form drawn without a `form` element (`component="div"`) is a form all the same.
const TYPED = ":is(form, .ant-form) :is(input:not([type='search'], [role='combobox'], [readonly]), textarea, [contenteditable='true']), textarea, [contenteditable='true']";
/** A panel that holds something a field cannot show as typed (a chosen file, rows that were added) marks it with `data-unsaved`. */
const HELD = ':is(.ant-drawer-open, .ant-modal-wrap) [data-unsaved]';
/** Also for a part of a page that is changed for another one, as the open task beside its list. */
export function useTyped(open: boolean | undefined) {
  const typed = useRef(false); const { modal } = Whole.useApp();
  useEffect(() => { typed.current = false; if (!open) return undefined; const saved = () => { typed.current = false; }; window.addEventListener(SAVED, saved); return () => window.removeEventListener(SAVED, saved); }, [open]);
  const note = (e: { target: EventTarget; nativeEvent: Event }) => { const at = e.target as HTMLElement; if (e.nativeEvent.isTrusted && at.matches?.(TYPED) && !/^search/i.test(at.getAttribute('placeholder') ?? '')) typed.current = true; };
  const ask = (close: () => void) => {
    if (!typed.current && !document.querySelector(HELD)) { close(); return; } const spanish = document.documentElement.lang === 'es';
    void modal.confirm({ title: spanish ? '¿Descartar lo que escribió?' : 'Discard what you typed?', content: spanish ? 'No está guardado.' : 'It is not saved.', okText: spanish ? 'Descartar' : 'Discard', cancelText: spanish ? 'Seguir escribiendo' : 'Keep editing', okButtonProps: { danger: true }, onOk: () => { typed.current = false; letGo = true; try { close(); } finally { letGo = false; } } });
  };
  return { note, ask };
}
/** 12. A panel or dialog takes the focus itself, by its name, and gives it back to the button that opened it, also when a screen takes it away as a whole
 *  instead of closing it (WCAG 2.4.3). The library leaves the focus on a frame without a name around a panel, and on nothing in the second case. */
function useFocusBack(open: boolean | undefined) {
  // Taken while it is drawn: once it stands, the focus is already inside.
  const [from, setFrom] = useState<Element | null>(() => (open ? opener() : null)); const [was, setWas] = useState(Boolean(open)); if (Boolean(open) !== was) { setWas(Boolean(open)); if (open) setFrom(opener()); }
  const back = useRef(from); useEffect(() => { back.current = from; });
  const give = (after: number) => { const e = back.current; window.setTimeout(() => { if (e instanceof HTMLElement && e.isConnected && (!document.activeElement || document.activeElement === document.body)) e.focus({ preventScroll: true }); }, after); };
  // Closed and still there: the library gives the focus back once the window has faded, to an entry of a menu that is gone by then.
  const shown = useRef(Boolean(open)); useEffect(() => { if (shown.current && !open) give(400); shown.current = Boolean(open); }, [open]);
  useEffect(() => () => give(0), []);
}
/** A window opened from a menu belongs to the button of that menu: the entry itself is gone when the window closes. */
let menuButton: HTMLElement | null = null;
const opener = (): Element | null => (menuButton?.isConnected ? menuButton : document.activeElement);
if (typeof window !== 'undefined') for (const press of ['pointerdown', 'keydown']) window.addEventListener(press, (e) => {
  const at = e.target instanceof Element ? e.target : null; const inMenu = at?.closest('.ant-dropdown, .ant-dropdown-menu-submenu'); const open = [...document.querySelectorAll<HTMLElement>('.ant-dropdown-open')].at(-1);
  if (inMenu && open) menuButton = open.matches('button, a, [tabindex]') ? open : open.querySelector<HTMLElement>('button, a'); else if (!at?.closest('[role=dialog]')) menuButton = null;
}, true);
/* A window that a key press opens takes the focus while that press is still going on, and the rest of the press would then press whatever holds the focus: the
 * cross, Cancel or OK. A window could so be opened and closed, or confirmed, by one Enter. The press ends where it was made. */
let pressing: KeyboardEvent | null = null; let byKey = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { pressing = e; byKey = true; }, true);
  window.addEventListener('pointerdown', () => { byKey = false; }, true);
  window.addEventListener('focusin', (e) => {
    const key = pressing; if (!key?.eventPhase || (key.key !== 'Enter' && key.key !== ' ')) return;
    const into = (e.target as Element).closest?.('[role=dialog]'); if (into && !into.contains(key.target as Node)) key.preventDefault();
  }, true);
}
const FIRST_FIELD = ['input:not([type=hidden])', 'textarea', '[contenteditable=true]'].map((f) => `.ant-modal-body ${f}:not([disabled]):not([readonly])`).join(', ');

/** These keep what is typed by themselves, or ask in their own way. */
const OWN_WAY = /ss-asks/;
function OneModal(props: ModalProps): ReactElement {
  const { note, ask } = useTyped(props.open); const { children, onCancel, afterOpenChange } = props; useFocusBack(props.open);
  // Never the cross: whoever presses Enter after opening it would close it again. With the keyboard the first field takes the focus; a finger gets no keyboard unasked.
  const opened = (open: boolean) => {
    const at = document.activeElement; const box = at?.closest<HTMLElement>('[role=dialog]');
    if (open && box && (at === box || at?.classList.contains('ant-modal-close'))) { const field = byKey ? box.querySelector<HTMLElement>(FIRST_FIELD) : null; if (field) field.focus({ preventScroll: true }); else { box.tabIndex = -1; box.focus({ preventScroll: true }); } }
    afterOpenChange?.(open);
  };
  // The button "Cancel" says what it does; Escape, the cross and a press beside the dialog happen by mistake.
  const cancel: ModalProps['onCancel'] = onCancel && ((e) => { const button = (e.target as HTMLElement | null)?.closest?.('.ant-modal-footer'); if (button || OWN_WAY.test(props.className ?? '')) onCancel(e); else ask(() => onCancel(e)); });
  return <Box {...props} afterOpenChange={opened} onCancel={cancel}><div className="ss-contents" onInputCapture={note}>{children}</div></Box>;
}
export const Modal = Object.assign(OneModal, Box) as unknown as typeof Box;
function OneDrawer(props: DrawerProps): ReactElement {
  const { note, ask } = useTyped(props.open); const { children, onClose, afterOpenChange } = props; useFocusBack(props.open);
  const opened = (open: boolean) => { const at = document.activeElement; if (open && at?.classList.contains('ant-drawer')) { const box = at.querySelector<HTMLElement>('[role=dialog]'); if (box) { box.tabIndex = -1; box.focus({ preventScroll: true }); } } afterOpenChange?.(open); };
  return <Side {...props} afterOpenChange={opened} onClose={onClose && ((e) => (OWN_WAY.test(`${props.className ?? ''} ${props.rootClassName ?? ''}`) ? onClose(e) : ask(() => onClose(e))))}><div className="ss-contents" onInputCapture={note}>{children}</div></Side>;
}
export const Drawer = Object.assign(OneDrawer, Side) as unknown as typeof Side;

/** 13. The cross of a message has a name. */
const OneAlert = ({ closable, onClose, ...rest }: AlertProps & { ref?: Ref<never> }): ReactElement => {
  const named = closable ? { 'aria-label': document.documentElement.lang === 'es' ? 'Cerrar' : 'Close', ...(onClose ? { onClose } : {}), ...(typeof closable === 'object' ? closable : {}) } : closable;
  return <Words {...rest} closable={named} />;
};
export const Alert = Object.assign(OneAlert, { ErrorBoundary: Words.ErrorBoundary }) as unknown as typeof Words;

/** 15. `<Link><Button>…</Button></Link>` was two stops of the Tab key for one step. The link keeps the focus and its ring (frame.css); the button leaves the row. */
const OneButton = ({ ref, ...rest }: ButtonProps & { ref?: Ref<HTMLButtonElement | HTMLAnchorElement> }): ReactElement => {
  const own = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null);
  useEffect(() => { const at = own.current; if (at?.parentElement?.closest('a[href]')) at.tabIndex = -1; });
  const both = useCallback((at: HTMLButtonElement | HTMLAnchorElement | null) => { own.current = at; if (typeof ref === 'function') ref(at); else if (ref) (ref as { current: unknown }).current = at; }, [ref]);
  return <Press {...rest} ref={both} />;
};
export const Button = Object.assign(OneButton, { Group: (Press as unknown as { Group?: unknown }).Group }) as unknown as typeof Press;
