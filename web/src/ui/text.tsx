/** Every text box keeps the whole of what was typed or pasted. The library would cut a paste at the limit without a word, so the limit is never
 *  given to it: the box says how many characters are too many, and nothing is saved until they are taken out. In a form the field's own rule
 *  refuses; outside one only the save button beside the box stops (lib/save-gate.ts). The server refuses the same (`fits`, the record engine). */
import { useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentType, type KeyboardEvent } from 'react';
import { useFieldProblem } from './field-problem';
import { holdBox } from '../lib/save-gate';

interface Box { value?: unknown; defaultValue?: unknown; maxLength?: number; status?: string; onChange?: (e: ChangeEvent<HTMLInputElement>) => void; onPressEnter?: (e: KeyboardEvent<HTMLInputElement>) => void; onFocus?: (e: ChangeEvent<HTMLInputElement>) => void; disabled?: boolean; readOnly?: boolean; [key: string]: unknown }

export function CheckedText({ box: Text, maxLength, ...props }: Box & { box: ComponentType<Record<string, unknown>> }) {
  const [own, setOwn] = useState(() => String(props.defaultValue ?? ''));
  const length = ('value' in props ? String(props.value ?? '') : own).length;
  const over = !props.disabled && !props.readOnly && maxLength !== undefined && length > maxLength ? length - maxLength : 0;
  const characters = over === 1 ? 'character' : 'characters';
  const problem = over ? (document.documentElement.lang === 'es' ? `Sobran ${over.toLocaleString('es-US')} caracteres (máximo ${maxLength!.toLocaleString('es-US')}).` : `${over.toLocaleString('en-US')} ${characters} too many (at most ${maxLength!.toLocaleString('en-US')}).`) : null;
  const { id, inForm } = useFieldProblem(problem);
  const at = useRef<Element | null>(null);
  useLayoutEffect(() => { holdBox(id, problem && !inForm ? at.current : null); return () => holdBox(id, null); }, [id, inForm, problem]);
  return (
    <>
      <Text
        {...props}
        {...(over ? { status: 'error', 'aria-invalid': true } : {})}
        onChange={(e: ChangeEvent<HTMLInputElement>) => { at.current = e.target; setOwn(e.target.value); props.onChange?.(e); }}
        onFocus={(e: ChangeEvent<HTMLInputElement>) => { at.current = e.target; props.onFocus?.(e); }}
        {...(props.onPressEnter ? { onPressEnter: (e: KeyboardEvent<HTMLInputElement>) => { if (!over) props.onPressEnter!(e); } } : {})}
      />
      {problem && <span className="ss-number-wrong" role="alert">{problem}</span>}
    </>
  );
}
