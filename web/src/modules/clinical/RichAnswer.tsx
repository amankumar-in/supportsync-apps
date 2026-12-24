// A long answer with formatting: bold, italic, bulleted and numbered lists, as in the paragraph editor of Jotform. Loaded only when a form asks for one.
import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef } from 'react';
import { Icon } from '../../ui/Icon';
import { cleanRich } from './forms-eval';

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
export default function RichAnswer({ id, labelledBy, disabled, t, value, onChange }: { id: string; labelledBy?: string; disabled?: boolean; t: Record<string, string>; value: unknown; onChange: (value: unknown) => void }) {
  const told = useRef(onChange); useEffect(() => { told.current = onChange; });
  const last = useRef(JSON.stringify(value ?? null));
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: false, blockquote: false, codeBlock: false, code: false, strike: false, horizontalRule: false, link: false })],
    content: (cleanRich(value) as JSONContent | null) ?? EMPTY, editable: !disabled, immediatelyRender: true,
    editorProps: { attributes: { id, class: 'cl-rich-words', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true', ...(labelledBy ? { 'aria-labelledby': labelledBy } : {}) } },
    onUpdate: ({ editor: e }) => { const next = cleanRich(e.getJSON()); last.current = JSON.stringify(next); told.current(next ?? undefined); },
  });
  // An answer from outside (a draft, a prefill) replaces what stands here; what was typed here is never written back over itself.
  useEffect(() => { const now = JSON.stringify(value ?? null); if (now === last.current) return; last.current = now; editor.commands.setContent((cleanRich(value) as JSONContent | null) ?? EMPTY, { emitUpdate: false }); }, [editor, value]);
  useEffect(() => { editor.setEditable(!disabled, false); }, [editor, disabled]);
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList') }) });
  const tool = (label: string, active: boolean, run: () => void, face: React.ReactNode) => <button type="button" className="cl-rich-tool" aria-label={label} title={label} aria-pressed={active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={run}>{face}</button>;
  const c = () => editor.chain().focus();
  return (
    <div className="cl-rich">
      {!disabled && <div className="cl-rich-bar cl-no-print">
        {tool(t.bold!, on.bold, () => c().toggleBold().run(), <b>B</b>)}{tool(t.italic!, on.italic, () => c().toggleItalic().run(), <i>I</i>)}
        {tool(t.bullets!, on.bullets, () => c().toggleBulletList().run(), <Icon name="list" />)}{tool(t.numbers!, on.numbers, () => c().toggleOrderedList().run(), <Icon name="numbers" />)}
      </div>}
      <EditorContent editor={editor} />
    </div>
  );
}
