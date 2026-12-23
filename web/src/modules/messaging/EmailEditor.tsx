// The words of an email: bold, lists, links and quotes, with the toolbar under the text as in Gmail and Front. What it gives back is the editor's own tree and the same
// words as plain text; the server keeps only what an email may hold. Files dropped or pasted on the words are attached.
import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Button, Input, Popover } from 'antd';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Tool } from '../../ui/document/Editor';
import { messageExtensions } from '../../ui/document/schema';
import { docOf, wordsOf } from './rich';
import '../../styles/document.css';

export interface EmailEditorHandle { focus: () => void }
interface Props {
  doc: JSONContent | null; onChange: (doc: JSONContent | null, words: string) => void; label: string; placeholder?: string; onSend?: () => void; onFiles?: (files: File[]) => void; onFocus?: () => void; onBlur?: () => void; autoFocus?: boolean; readOnly?: boolean; id?: string;
}
function LinkTool({ editor, on }: { editor: Editor; on: boolean }) {
  const [open, setOpen] = useState(false); const [href, setHref] = useState(''); const [words, setWords] = useState('');
  const bare = editor.state.selection.empty && !on;
  const show = (next: boolean) => { if (next) { setHref(String(editor.getAttributes('link').href ?? '')); setWords(''); } setOpen(next); };
  const save = () => {
    const typed = href.trim(); if (!typed) return; const to = /^(https?:|mailto:|tel:)/i.test(typed) ? typed : typed.includes('@') ? `mailto:${typed}` : `https://${typed}`;
    if (bare) editor.chain().focus().insertContent({ type: 'text', text: words.trim() || typed, marks: [{ type: 'link', attrs: { href: to } }] }).run(); else editor.chain().focus().extendMarkRange('link').setLink({ href: to }).run();
    setOpen(false);
  };
  return (
    <Popover trigger="click" open={open} onOpenChange={show} destroyOnHidden content={(
      <div className="msg-link-pop">
        {bare && <Input value={words} onChange={(e) => setWords(e.target.value)} placeholder="Words" aria-label="Words of the link" />}
        <Input value={href} onChange={(e) => setHref(e.target.value)} onPressEnter={save} placeholder="Web address or email" aria-label="Address of the link" autoFocus />
        <div className="msg-link-do">{on && <Button size="small" type="text" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); setOpen(false); }}>Remove link</Button>}<Button size="small" type="primary" disabled={!href.trim()} onClick={save}>{on ? 'Save' : 'Add link'}</Button></div>
      </div>
    )}>
      <span><Tool icon="link" label="Link" on={on} run={() => undefined} /></span>
    </Popover>
  );
}

export const EmailEditor = forwardRef<EmailEditorHandle, Props>(function EmailEditor({ doc, onChange, label, placeholder = '', onSend, onFiles, onFocus, onBlur, autoFocus, readOnly, id }, ref) {
  const told = useRef({ onChange, onSend, onFiles, onFocus, onBlur }); useEffect(() => { told.current = { onChange, onSend, onFiles, onFocus, onBlur }; });
  const last = useRef(doc);
  const [extensions] = useState(() => messageExtensions(placeholder));
  const editor = useEditor({
    extensions, content: doc ?? docOf(''), editable: !readOnly, autofocus: autoFocus ? 'end' : false, immediatelyRender: true,
    editorProps: {
      attributes: { class: 'dc-words msg-email-words', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, spellcheck: 'true', ...(id ? { id } : {}) },
      handleKeyDown: (_, e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { told.current.onSend?.(); return true; } return false; },
      handlePaste: (_, e) => { const files = [...(e.clipboardData?.files ?? [])]; if (!files.length || !told.current.onFiles || e.clipboardData?.getData('text/plain')) return false; told.current.onFiles(files); return true; },
      handleDrop: (_, e) => { const files = [...((e as DragEvent).dataTransfer?.files ?? [])]; if (!files.length || !told.current.onFiles) return false; e.preventDefault(); told.current.onFiles(files); return true; },
    },
    onUpdate: ({ editor: e }) => { const now = e.isEmpty ? null : e.getJSON(); last.current = now; told.current.onChange(now, now ? wordsOf(now) : ''); },
    onFocus: () => told.current.onFocus?.(), onBlur: () => told.current.onBlur?.(),
  });
  // Words from outside (a template, a draft, AI) replace what stands here; what was typed here is never written back over itself.
  useEffect(() => { if (doc === last.current) return; last.current = doc; editor.commands.setContent(doc ?? docOf(''), { emitUpdate: false }); }, [editor, doc]);
  useEffect(() => { editor.setEditable(!readOnly, false); }, [editor, readOnly]);
  useImperativeHandle(ref, () => ({ focus: () => { editor.commands.focus('end'); } }), [editor]);
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), bullet: e.isActive('bulletList'), number: e.isActive('orderedList'), quote: e.isActive('blockquote'), link: e.isActive('link') }) });
  const c = () => editor.chain().focus();
  return (
    <div className="msg-email">
      <EditorContent editor={editor} />
      {!readOnly && (
        <div className="msg-email-bar" role="toolbar" aria-label="Formatting">
          <Tool label="Bold" on={s.bold} run={() => c().toggleBold().run()} /><Tool label="Italic" on={s.italic} run={() => c().toggleItalic().run()} /><Tool label="Underline" on={s.underline} run={() => c().toggleUnderline().run()} />
          <Tool icon="list" label="Bullets" on={s.bullet} run={() => c().toggleBulletList().run()} /><Tool icon="numbers" label="Numbered list" on={s.number} run={() => c().toggleOrderedList().run()} /><Tool icon="quote" label="Quote" on={s.quote} run={() => c().toggleBlockquote().run()} /><LinkTool editor={editor} on={s.link} />
        </div>
      )}
    </div>
  );
});
