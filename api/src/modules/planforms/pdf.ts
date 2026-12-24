// Writes values into the plan's own fillable PDF and reads them back.
//
// The plan publishes its forms protected: opening needs no password, and the protection says what a reader may do
// (fill the form and print it, but not change or reassemble it). Filling is what the plan allows, so the filled copy
// keeps exactly the same protection settings as the blank. Signature controls are never written: software does not sign.
import { count } from '../../lib/words.js';
import { randomBytes } from 'node:crypto';
import { PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFRadioGroup, PDFRawStream, PDFTextField, StandardFonts, type PDFField } from '@cantoo/pdf-lib';
import type { FormDef } from './maps.js';

export interface Values { text: Record<string, string>; checks: Record<string, string> }
export interface FillProblem { control: string; message: string }
export interface FieldFact { maxLength?: number; multiline?: boolean }

interface Protection { printing: boolean | 'lowResolution' | 'highResolution'; modifying: boolean; copying: boolean; annotating: boolean; fillingForms: boolean; contentAccessibility: boolean; documentAssembly: boolean }

/** The plan's protection settings on a published PDF, or null when it is not protected. */
export function protectionOf(bytes: Uint8Array): Protection | null {
  const raw = Buffer.from(bytes).toString('latin1');
  const at = raw.search(/\/Filter\s*\/Standard/);
  if (at < 0) return null;
  const from = raw.lastIndexOf('obj', at);
  const window = raw.slice(from < 0 ? Math.max(0, at - 600) : from, raw.indexOf('endobj', at) > 0 ? raw.indexOf('endobj', at) : at + 600);
  const p = /\/P\s+(-?\d+)/.exec(window);
  if (!p) return null;
  const flags = Number(p[1]) >>> 0;
  const bit = (n: number) => Boolean((flags >>> (n - 1)) & 1);
  return { printing: bit(3) ? (bit(12) ? 'highResolution' : 'lowResolution') : false, modifying: bit(4), copying: bit(5), annotating: bit(6), fillingForms: bit(9), contentAccessibility: bit(10), documentAssembly: bit(11) };
}

async function open(bytes: Uint8Array, isProtected: boolean): Promise<PDFDocument> {
  return PDFDocument.load(bytes, isProtected ? { password: '', updateMetadata: false } : { updateMetadata: false });
}

/** Leftovers of the blank's own cross-reference and protection records, which the saved copy replaces with its own. */
function dropStale(doc: PDFDocument): void {
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFDict ? object : object instanceof PDFRawStream ? object.dict : null;
    if (!dict) continue;
    const type = dict.get(PDFName.of('Type'));
    const filter = dict.get(PDFName.of('Filter'));
    if (type?.toString() === '/XRef' || filter?.toString() === '/Standard') doc.context.delete(ref);
  }
}

const fieldsByName = (doc: PDFDocument) => new Map<string, PDFField>(doc.getForm().getFields().map((f) => [f.getName(), f]));

/** Sets a checkbox or radio group to one of its choices, or clears it, whatever kind of button the PDF made it. */
function setChoice(field: PDFCheckBox | PDFRadioGroup, on: string | null): boolean {
  let found = false;
  for (const widget of field.acroField.getWidgets()) {
    const value = widget.getOnValue();
    const match = on !== null && value?.decodeText() === on;
    if (match && value) { field.acroField.dict.set(PDFName.of('V'), value); found = true; }
    widget.setAppearanceState(match && value ? value : PDFName.of('Off'));
  }
  if (!found) field.acroField.dict.set(PDFName.of('V'), PDFName.of('Off'));
  return found || on === null;
}

/** Whether the box holds anything: read from its plain value, which also a rich-text box has. */
function holds(field: PDFField): boolean {
  if (field instanceof PDFTextField) { const v = field.acroField.getValue(); return Boolean(v && 'decodeText' in v && v.decodeText()); }
  if (field instanceof PDFDropdown) return field.getSelected().some((v) => v.trim());
  if (!(field instanceof PDFCheckBox || field instanceof PDFRadioGroup)) return false; const v = field.acroField.dict.lookup(PDFName.of('V'));
  return (v instanceof PDFName && v.decodeText() !== 'Off') || field.acroField.getWidgets().some((w) => { const state = w.getAppearanceState(); return Boolean(state) && state!.decodeText() !== 'Off'; });
}

/** The filled form. Values for controls the map marks as never filled are refused. */
export async function fill(blankBytes: Uint8Array, form: FormDef, values: Values): Promise<{ bytes: Uint8Array; problems: FillProblem[]; /** Boxes the publisher's blank came with a value in, which nobody gave: emptied in this copy. */ cleared: string[] }> {
  const protection = protectionOf(blankBytes);
  if (protection && !protection.fillingForms) throw new Error(`${form.id} is protected by the plan and can’t be filled in.`);
  const doc = await open(blankBytes, Boolean(protection));
  if (protection) dropStale(doc);
  const fields = fieldsByName(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const drawable = new Set(font.getCharacterSet());
  const problems: FillProblem[] = [];
  const never = new Set(form.controls.filter((c) => c.fill === 'never' || c.type === 'signature').map((c) => c.name));
  const known = new Set(form.controls.map((c) => c.name));

  for (const [name, value] of Object.entries(values.text)) {
    if (!value) continue;
    if (never.has(name)) { problems.push({ control: name, message: 'Software never fills signature fields.' }); continue; }
    const field = fields.get(name);
    if (known.has(name) && field instanceof PDFDropdown) { if (!field.getOptions().includes(value)) problems.push({ control: name, message: `“${value}” isn’t an option on this form.` }); else { field.select(value); field.updateAppearances(font); } continue; }
    if (!known.has(name) || !(field instanceof PDFTextField)) { problems.push({ control: name, message: 'This field isn’t on the form.' }); continue; }
    const bad = [...value].filter((ch) => ch !== '\n' && !drawable.has(ch.codePointAt(0)!));
    if (bad.length) { problems.push({ control: name, message: `The form cannot print ${[...new Set(bad)].map((ch) => `“${ch}”`).join(', ')}. Write it by hand on the printed copy.` }); continue; }
    const max = field.getMaxLength();
    if (max !== undefined && value.length > max) { problems.push({ control: name, message: `The form allows ${count(max, 'character')} here; this has ${value.length}.` }); continue; }
    field.setText(value);
    // Only the controls written here are redrawn; every other control keeps the plan's own drawing.
    field.updateAppearances(font);
  }
  for (const [name, on] of Object.entries(values.checks)) {
    if (!on) continue;
    if (never.has(name)) { problems.push({ control: name, message: 'Software never fills signature fields.' }); continue; }
    const field = fields.get(name);
    if (!known.has(name) || !(field instanceof PDFCheckBox || field instanceof PDFRadioGroup)) { problems.push({ control: name, message: 'This field isn’t on the form.' }); continue; }
    if (!setChoice(field, on)) problems.push({ control: name, message: `“${on}” isn’t an option on this form.` });
  }

  // Some blanks come with a box already filled. Nothing here says that it is true, so it is cleared where nobody gave a value: every such box, also one that the map does not name as prefilled (PROG-144).
  // A box that the reader cannot change either is the publisher's own print and stays.
  const cleared: string[] = [];
  for (const [name, field] of fields) {
    if (values.text[name] || values.checks[name] || field.isReadOnly() || !holds(field)) continue; cleared.push(name);
    if (field instanceof PDFTextField) { field.setText(undefined); field.updateAppearances(font); } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) setChoice(field, null); else if (field instanceof PDFDropdown) { field.clear(); field.updateAppearances(font); }
  }
  if (form.flatten) doc.getForm().flatten({ updateFieldAppearances: false });
  if (protection) doc.encrypt({ userPassword: '', ownerPassword: randomBytes(24).toString('hex'), permissions: protection });
  return { bytes: await doc.save({ updateFieldAppearances: false }), problems, cleared };
}

/** What a filled copy holds, read from the file itself. */
export async function readBack(bytes: Uint8Array): Promise<Values> {
  const doc = await open(bytes, Boolean(protectionOf(bytes)));
  const out: Values = { text: {}, checks: {} };
  for (const field of doc.getForm().getFields()) {
    if (field instanceof PDFTextField) {
      const value = field.acroField.getValue();
      const text = value && 'decodeText' in value ? value.decodeText() : '';
      if (text) out.text[field.getName()] = text;
    } else if (field instanceof PDFDropdown) { const [chosen] = field.getSelected(); if (chosen) out.text[field.getName()] = chosen;
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      const value = field.acroField.dict.lookup(PDFName.of('V'));
      const on = value instanceof PDFName ? value.decodeText() : '';
      if (on && on !== 'Off') out.checks[field.getName()] = on;
    }
  }
  return out;
}

/** Limits the blank itself sets on its text controls, so the screen can hold people to them while they type. */
export async function fieldFacts(blankBytes: Uint8Array): Promise<Record<string, FieldFact>> {
  const doc = await open(blankBytes, Boolean(protectionOf(blankBytes)));
  const out: Record<string, FieldFact> = {};
  for (const field of doc.getForm().getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    const maxLength = field.getMaxLength();
    const multiline = field.isMultiline();
    if (maxLength !== undefined || multiline) out[field.getName()] = { ...(maxLength !== undefined ? { maxLength } : {}), ...(multiline ? { multiline } : {}) };
  }
  return out;
}

/** Characters the form's print font can draw. */
export async function printable(value: string): Promise<string[]> {
  const doc = await PDFDocument.create();
  const known = new Set((await doc.embedFont(StandardFonts.Helvetica)).getCharacterSet());
  return [...new Set([...value].filter((ch) => ch !== '\n' && !known.has(ch.codePointAt(0)!)))];
}
