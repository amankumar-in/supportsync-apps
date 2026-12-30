// The text of a letter, a document to sign or a consent form: written as it will look, with the fields of the record as named chips. Conditions and lists have a start
// and an end that are put in, and taken out, together.
import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type NodeViewProps } from '@tiptap/react';
import { Button, Dropdown, Form, Input, Modal, Select, Tooltip } from 'antd';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../../ui/Icon';
import '../../../styles/document.css';
import '../../../styles/documents-merge.css';
import { isPart, labelOf, nameOf, readCondition, readField, readTable, toDoc, toText, unpaired, writeCondition, writeField, writeTable, type Condition, type Group, type LineKind, type TableCode, type Test } from './model';

interface Around { groups: Group[]; edit: (at: number, code: string) => void; editable: boolean; /** Fields the server does not know: marked in red. */ wrong: string[] }
const NO_FIELDS: string[] = [];
const Fields = createContext<Around>({ groups: [], edit: () => undefined, editable: false, wrong: [] });

/** The list a place in the text stands in: its key, or null. */
function insideOf(editor: Editor, at: number): string | null {
  const open: string[] = [];
  editor.state.doc.nodesBetween(0, Math.min(at, editor.state.doc.content.size), (n, pos) => { if (n.type.name === 'part' && pos < at) { const c = String(n.attrs.code).trim(); if (c.startsWith('#each ')) open.push(c.slice(6).trim()); else if (c === '/each') open.pop(); } });
  return open.at(-1) ?? null;
}
function Chip({ node, editor, getPos, selected }: NodeViewProps) {
  const { groups, edit, editable, wrong } = useContext(Fields); const code = String(node.attrs.code); const at = getPos(); const c = code.trim();
  const label = labelOf(code, groups, at === undefined ? null : insideOf(editor, at)); const opens = editable && !/^(else|\/|#each)/.test(c);
  return <NodeViewWrapper as="span" className={`dm-chip${isPart(c) ? ' is-part' : ''}${!isPart(c) && wrong.includes(c.split('|')[0]!.trim()) ? ' is-wrong' : ''}${selected ? ' is-picked' : ''}`}>{opens ? <button type="button" onClick={() => { const p = getPos(); if (p !== undefined) edit(p, code); }}>{label}</button> : label}</NodeViewWrapper>;
}
const chip = (name: 'field' | 'part') => Node.create({
  name, group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes: () => ({ code: { default: '', parseHTML: (el) => el.getAttribute('data-code') ?? '', renderHTML: (a) => ({ 'data-code': a.code as string }) } }),
  parseHTML: () => [{ tag: `span[data-${name}]` }], renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { [`data-${name}`]: '' })],
  renderText: ({ node }) => `{{${String(node.attrs.code)}}}`, addNodeView: () => ReactNodeViewRenderer(Chip),
});
const Line = Node.create({
  name: 'line', group: 'block', content: 'inline*', priority: 1000,
  addAttributes: () => ({ kind: { default: 'text', keepOnSplit: true, parseHTML: (el) => el.getAttribute('data-kind') ?? 'text', renderHTML: (a) => ({ 'data-kind': a.kind as string }) }, indent: { default: '', rendered: false }, lead: { default: 0, rendered: false, keepOnSplit: false } }),
  parseHTML: () => [{ tag: 'p[data-kind]' }, { tag: 'h1', attrs: { kind: 'h1' } }, { tag: 'h2', attrs: { kind: 'h2' } }, { tag: 'h3', attrs: { kind: 'h2' } }, { tag: 'li', attrs: { kind: 'bullet' } }, { tag: 'p' }, { tag: 'div' }],
  renderHTML: ({ HTMLAttributes }) => ['p', mergeAttributes(HTMLAttributes), 0],
  addKeyboardShortcuts() {
    const kind = () => this.editor.state.selection.$from.parent.attrs.kind as LineKind; const to = (k: LineKind) => this.editor.commands.updateAttributes('line', { kind: k, indent: '' });
    return {
      // Enter after a heading goes on as text; on an empty bullet it ends the list.
      Enter: () => { const { $from, empty } = this.editor.state.selection; if (kind() === 'bullet' && !$from.parent.content.size) return to('text'); if (['h1', 'h2', 'strong', 'break'].includes(kind()) && empty && $from.parentOffset === $from.parent.content.size) return this.editor.chain().splitBlock().updateAttributes('line', { kind: 'text', indent: '' }).run(); return false; },
      Backspace: () => { const { $from, empty } = this.editor.state.selection; return empty && $from.parentOffset === 0 && kind() !== 'text' ? to('text') : false; },
    };
  },
});
/** Half a condition is never left behind: what lost its other half goes in the same step, and comes back with it on undo. */
const Pairs = Extension.create({
  name: 'pairs',
  addProseMirrorPlugins: () => [new Plugin({ appendTransaction: (trs, _old, state) => {
    if (!trs.some((t) => t.docChanged)) return null; const parts: Array<{ pos: number; code: string }> = []; state.doc.descendants((n, pos) => { if (n.type.name === 'part') parts.push({ pos, code: String(n.attrs.code) }); });
    const loose = unpaired(parts.map((p) => p.code)); if (!loose.length) return null; const tr = state.tr; for (const i of loose.reverse()) tr.delete(parts[i]!.pos, parts[i]!.pos + 1); return tr;
  } })],
});
/** What somebody still has to write in their own words ("[DATE OF THE NOTICE]") is marked in the text. */
const Blanks = Extension.create({
  name: 'blanks',
  addProseMirrorPlugins: () => [new Plugin({ props: { decorations: (state) => {
    const found: Decoration[] = []; state.doc.descendants((n, pos) => { if (n.isText) for (const hit of (n.text ?? '').matchAll(/\[[^\]\n]{8,}\]/g)) found.push(Decoration.inline(pos + hit.index, pos + hit.index + hit[0].length, { class: 'dm-blank' })); });
    return DecorationSet.create(state.doc, found);
  } } })],
});
/** Only what the printed page can show: no bold inside a line. A table is one chip on a line of its own. */
const BARE = StarterKit.configure({ document: false, paragraph: false, heading: false, blockquote: false, bulletList: false, orderedList: false, listItem: false, listKeymap: false, bold: false, italic: false, strike: false, underline: false, link: false, code: false, codeBlock: false, hardBreak: false, horizontalRule: false, trailingNode: false });
const EXTENSIONS = [Node.create({ name: 'doc', topNode: true, content: 'line+' }), Line, BARE, chip('field'), chip('part'), Pairs, Blanks];
const STYLES: Array<[LineKind, string]> = [['text', 'Text'], ['h1', 'Heading'], ['h2', 'Small heading'], ['strong', 'Bold line'], ['bullet', 'Bullet']];
const TESTS: Array<{ value: Test; label: string }> = [{ value: 'filled', label: 'is filled' }, { value: 'empty', label: 'is empty' }, { value: 'is', label: 'is' }, { value: 'not', label: 'is not' }];
type Asking = { at: number | null; kind: 'field'; path: string; filters: string; fallback: string } | { at: number | null; kind: 'if'; condition: Condition } | { at: number; kind: 'raw'; code: string } | { at: number | null; kind: 'table'; table: TableCode };

/** Works inside a Form.Item (value, onChange) and by itself. `message`: words and fields only, for a text or email (no headings, conditions or page breaks). `plain` is for words without a layout, such as the subject of a task: a line, or a few lines, with fields and nothing else. A letter that is already filled in passes no groups: then only its words and headings can be changed. */
export function MergeEditor({ value = '', onChange, groups, label, disabled, id, message = false, plain, wrong = NO_FIELDS }: { value?: string; onChange?: (text: string) => void; groups: Group[]; label: string; disabled?: boolean; id?: string; message?: boolean; plain?: 'line' | 'text'; /** Fields that do not exist, as the server named them. */ wrong?: string[] }) {
  const [ask, setAsk] = useState<Asking | null>(null); const last = useRef(value); const told = useRef(onChange); useEffect(() => { told.current = onChange; });
  const editor = useEditor({
    extensions: EXTENSIONS, content: toDoc(value, message), editable: !disabled, immediatelyRender: true,
    editorProps: {
      attributes: { class: 'dc-words dm-words', role: 'textbox', 'aria-multiline': plain === 'line' ? 'false' : 'true', 'aria-label': label, spellcheck: 'true', ...(id ? { id } : {}) },
      handleKeyDown: (_view, event) => plain === 'line' && event.key === 'Enter',
      // Text from elsewhere comes in line by line, and codes in it become fields.
      handlePaste: (view, event) => { const text = event.clipboardData?.getData('text/plain'); if (!text || event.clipboardData?.types.includes('application/x-supportsync-merge')) return false; const doc = view.state.schema.nodeFromJSON(toDoc(plain === 'line' ? text.replace(/\s*\n\s*/g, ' ') : text, message)); view.dispatch(view.state.tr.replaceSelection(doc.slice(1, doc.content.size - 1)).scrollIntoView()); return true; },
    },
    onUpdate: ({ editor: e }) => { last.current = toText(e.getJSON()); told.current?.(last.current); },
  });
  useEffect(() => { editor.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => { if (value !== last.current) { last.current = value; editor.commands.setContent(toDoc(value, message), { emitUpdate: false }); } }, [editor, value, message]);
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ kind: (e.state.selection.$from.parent.attrs.kind ?? 'text') as LineKind, undo: e.can().undo(), redo: e.can().redo(), inside: insideOf(e, e.state.selection.from) }) });
  const around = useMemo<Around>(() => ({ groups, wrong, editable: !disabled && !plain, edit: (at, code) => { const c = code.trim(); if (c.startsWith('table ')) { setAsk({ at, kind: 'table', table: readTable(c) }); return; } if (!c.startsWith('#if')) { setAsk({ at, kind: 'field', ...readField(c) }); return; } const condition = readCondition(c); setAsk(condition ? { at, kind: 'if', condition } : { at, kind: 'raw', code: c.slice(4) }); } }), [groups, wrong, disabled, plain]);
  const here = (inside: string | null) => groups.filter((g) => !g.list || g.key === inside).sort((a, b) => Number(Boolean(b.list)) - Number(Boolean(a.list)));
  const put = (code: string) => editor.chain().focus().insertContent({ type: 'field', attrs: { code } }).run();
  const surround = (start: string, end: string, list?: boolean) => {
    const { from, to, $from, $to } = editor.state.selection; const part = (code: string) => editor.schema.nodes.part!.create({ code }); const tr = editor.state.tr; const whole = $from.parentOffset === 0;
    // A list's end stands on a line of its own, so that every item starts a new line.
    if (list) tr.insert($to.after(), editor.schema.nodes.line!.create(null, part(end))); else tr.insert(to, part(end));
    tr.insert(from, part(start)); if (whole) tr.setNodeAttribute($from.before(), 'lead', Number($from.parent.attrs.lead) + 1); editor.view.dispatch(tr); editor.commands.focus(from + 1);
  };
  const lists = groups.filter((g) => g.list);
  const save = () => {
    if (!ask) return;
    if (ask.kind === 'table' && ask.at === null) { const line = { type: 'line', content: [{ type: 'field', attrs: { code: writeTable(ask.table) } }] }; setAsk(null); const { $from } = editor.state.selection; editor.chain().focus().insertContentAt($from.parent.content.size ? $from.after() : { from: $from.before(), to: $from.after() }, [line, { type: 'line' }]).run(); return; }
    const code = ask.kind === 'table' ? writeTable(ask.table) : ask.kind === 'field' ? writeField(ask) : ask.kind === 'if' ? writeCondition(ask.condition) : `#if ${ask.code.trim()}`; setAsk(null);
    if (ask.at === null) { if (ask.kind === 'field') put(code); else surround(code, '/if'); return; } const { at } = ask; editor.chain().command(({ tr }) => { tr.setNodeMarkup(at, undefined, { code }); return true; }).focus().run();
  };
  const at = ask?.at ?? editor.state.selection.from; const choices = here(insideOf(editor, at)).map((g) => ({ label: g.label.replace(/\s*\(a list\)$/, ''), options: [...new Map(g.fields.map((f) => [f.path.split('|')[0]!.trim(), f])).entries()].map(([path, f]) => ({ value: path, label: f.label })) }));
  const all = [...choices, ...(ask?.kind === 'if' && lists.length ? [{ label: 'Lists', options: lists.map((g) => ({ value: g.key, label: nameOf(g.key, groups) })) }] : [])];
  const known = (path: string) => (all.some((g) => g.options.some((o) => o.value === path)) || !path ? all : [...all, { label: 'Other', options: [{ value: path, label: nameOf(path, groups) }] }]);
  if (plain) return (
    <Fields.Provider value={around}>
      <div className={`dm is-plain is-${plain}${disabled ? ' is-off' : ''}`}>
        <EditorContent editor={editor} />
        {!disabled && <Select className="dm-put" variant="borderless" value={null} placeholder="Add field" aria-label={`Add a field to ${label}`} popupMatchSelectWidth={320} options={choices} showSearch={{ optionFilterProp: 'label' }} onChange={(path: string | null) => { if (path) put(path); }} />}
      </div>
    </Fields.Provider>
  );
  return (
    <Fields.Provider value={around}>
      <div className={message ? 'dc dm is-message' : 'dc dm'}>
        {!disabled && (
          <div className="dc-bar" role="toolbar" aria-label="Formatting">
            {!message && <Dropdown trigger={['click']} menu={{ items: STYLES.map(([kind, l]) => ({ key: kind, label: l, onClick: () => editor.chain().focus().updateAttributes('line', { kind, indent: '' }).run() })) }}><button type="button" className="dc-tool dc-style">{STYLES.find(([k]) => k === s.kind)?.[1] ?? 'Page break'}<Icon name="down" size={12} /></button></Dropdown>}
            {groups.length > 0 && <><button type="button" className="dc-tool dc-style" onClick={() => setAsk({ at: null, kind: 'field', path: '', filters: '', fallback: '' })}><Icon name="plus" />Field</button>
            {!message && <Dropdown trigger={['click']} menu={{ items: [
              { key: 'if', label: 'Condition', onClick: () => setAsk({ at: null, kind: 'if', condition: { path: '', test: 'filled', value: '' } }) },
              ...(lists.length ? [{ key: 'list', label: 'List', children: lists.map((g) => ({ key: g.key, label: nameOf(g.key, groups), onClick: () => surround(`#each ${g.key}`, '/each', true) })) }] : []),
              ...(lists.length ? [{ key: 'table', label: 'Table', children: lists.map((g) => ({ key: `t:${g.key}`, label: nameOf(g.key, groups), onClick: () => setAsk({ at: null, kind: 'table', table: { path: g.key, columns: g.fields.slice(0, 3).map((f) => ({ path: f.path, label: f.label })) } }) })) }] : []),
              { key: 'break', label: 'Page break', onClick: () => editor.chain().focus().insertContent([{ type: 'line', attrs: { kind: 'break', indent: '' } }, { type: 'line' }]).run() },
            ] }}><button type="button" className="dc-tool dc-style"><Icon name="plus" />Insert</button></Dropdown>}</>}
            {(['undo', 'redo'] as const).map((k) => <Tooltip key={k} title={k === 'undo' ? 'Undo' : 'Redo'}><button type="button" className="dc-tool" aria-label={k === 'undo' ? 'Undo' : 'Redo'} disabled={!s[k]} onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus()[k]().run()}><Icon name={k === 'undo' ? 'undo' : 'refresh'} /></button></Tooltip>)}
          </div>
        )}
        <div className="dc-paper"><EditorContent editor={editor} /></div>
      </div>
      <Modal open={Boolean(ask)} title={ask?.kind === 'field' ? 'Field' : ask?.kind === 'table' ? `Table: ${nameOf(ask.table.path, groups)}` : 'Condition'} onCancel={() => setAsk(null)} destroyOnHidden width={440}
        footer={[<Button key="c" onClick={() => setAsk(null)}>Cancel</Button>, <Button key="s" type="primary" disabled={ask?.kind === 'if' ? !ask.condition.path || (['is', 'not'].includes(ask.condition.test) && !ask.condition.value.trim()) : ask?.kind === 'raw' ? !ask.code.trim() : ask?.kind === 'table' ? !ask.table.columns.length || ask.table.columns.some((c) => !c.path || !c.label.trim()) : !ask?.path} onClick={save}>{`${ask?.at === null ? 'Add' : 'Save'} ${ask?.kind === 'field' ? 'field' : ask?.kind === 'table' ? 'table' : 'condition'}`}</Button>]}>
        {ask?.kind === 'field' && <Form layout="vertical">
          <Form.Item label="Field"><Select value={ask.path || undefined} placeholder="Search fields" options={known(ask.path)} showSearch={{ optionFilterProp: 'label' }} onChange={(path: string) => setAsk({ ...ask, path, filters: groups.flatMap((g) => g.fields).find((f) => f.path.split('|')[0]!.trim() === path)?.path.split('|').slice(1).join('|').trim() ?? '' })} /></Form.Item>
          <Form.Item label={message ? 'If empty, write' : 'If empty, print'}><Input value={ask.fallback} maxLength={120} onChange={(e) => setAsk({ ...ask, fallback: e.target.value })} /></Form.Item>
        </Form>}
        {ask?.kind === 'if' && <Form layout="vertical">
          <Form.Item label="Print this part if"><Select value={ask.condition.path || undefined} placeholder="Search fields" options={known(ask.condition.path)} showSearch={{ optionFilterProp: 'label' }} onChange={(path: string) => setAsk({ ...ask, condition: { ...ask.condition, path } })} /></Form.Item>
          <Form.Item label="Test"><Select value={ask.condition.test} options={TESTS} onChange={(test: Test) => setAsk({ ...ask, condition: { ...ask.condition, test } })} /></Form.Item>
          {['is', 'not'].includes(ask.condition.test) && <Form.Item label="Value"><Input value={ask.condition.value} maxLength={120} onChange={(e) => setAsk({ ...ask, condition: { ...ask.condition, value: e.target.value } })} /></Form.Item>}
        </Form>}
        {ask?.kind === 'table' && (() => {
          const { table } = ask; const set = (columns: TableCode['columns']) => setAsk({ ...ask, table: { ...table, columns } }); const own = groups.find((g) => g.list && g.key === table.path)?.fields ?? []; const free = own.filter((f) => !table.columns.some((c) => c.path === f.path));
          return <Form layout="vertical"><Form.Item label="Columns"><div className="dm-columns">{table.columns.map((c, i) => <div key={i} className="dm-column">
            <Select aria-label={`Field of column ${i + 1}`} value={c.path || undefined} options={[...own.filter((f) => f.path === c.path), ...free].map((f) => ({ value: f.path, label: f.label }))} showSearch={{ optionFilterProp: 'label' }} onChange={(path: string) => set(table.columns.map((x, j) => (j === i ? { path, label: own.find((f) => f.path === path)?.label ?? x.label } : x)))} />
            <Input aria-label={`Heading of column ${i + 1}`} value={c.label} maxLength={60} onChange={(e) => set(table.columns.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${c.label}`} onClick={() => set(table.columns.filter((_, j) => j !== i))} />
          </div>)}{free.length > 0 && table.columns.length < 8 && <Button type="link" size="small" icon={<Icon name="plus" />} onClick={() => set([...table.columns, { path: free[0]!.path, label: free[0]!.label }])}>Add column</Button>}</div></Form.Item></Form>;
        })()}
        {ask?.kind === 'raw' && <Form layout="vertical"><Form.Item label="Print this part if"><Input value={ask.code} onChange={(e) => setAsk({ ...ask, code: e.target.value })} /></Form.Item></Form>}
      </Modal>
    </Fields.Provider>
  );
}
