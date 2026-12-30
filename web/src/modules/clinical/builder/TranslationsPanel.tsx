// The languages of a form: every text beside its English, the words of its buttons, a spreadsheet for the translator, and who read the result.
// Nothing here translates by itself. Precedent: the Translate tab of Qualtrics, with its export for translators.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Select, Upload } from 'antd';
import { useMemo, useState } from 'react';
import { api, download } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Notice, Nothing, Section, Status } from '../../../ui/Page';
import { errorText, type FormDetail } from '../api';
import { directionOf, FORM_WORDS, languageName, languageOwnName, languages, languageTag, missingTranslations, textsOf, tr, withText, wordsNeeded, type FormDefinition, type Lang } from '../forms-eval';
import { act } from './Extras';
import type { Mutate } from './FieldProperties';

interface Came { lang: Lang; texts: Record<string, string>; words: Record<string, string>; dropped: string[] }
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function TranslationsPanel({ detail, def, mutate, disabled, mayReview, saveNow, onDone }: { detail: FormDetail; def: FormDefinition; mutate: Mutate; disabled?: boolean; mayReview: boolean; saveNow: () => Promise<boolean>; onDone: (next: FormDetail) => void }) {
  const { message, modal } = App.useApp();
  const formId = detail.form.id;
  const others: Lang[] = def.languages.filter((l) => l !== 'en');
  const [picked, setPicked] = useState<Lang | null>(null);
  const lang = picked && others.includes(picked) ? picked : others[0];
  const [open, setOpen] = useState(false); const [onlyMissing, setOnlyMissing] = useState(false);
  const known = useQuery({ queryKey: ['clinical', 'form-words', lang], enabled: Boolean(lang && lang !== 'es' && !disabled), queryFn: () => api<{ words: Record<string, string> }>(`/api/forms/words?lang=${lang}`).then((r) => r.words) });
  const texts = useMemo(() => textsOf(def), [def]);
  const add = (l: Lang) => { mutate((draft) => { draft.languages = [...draft.languages, l]; }); setPicked(l); };
  const free = languages.filter((l) => !def.languages.includes(l.code)).map((l) => ({ value: l.code, label: `${l.name} · ${l.own}` }));
  const adder = !disabled && <Select aria-label="Add a language" placeholder="Add a language" className="clb-lang-add" showSearch={{ optionFilterProp: 'label' }} value={null} options={free} onChange={(l: Lang | null) => { if (l) add(l); }} />;
  if (!lang) return <Nothing title="English only" action={adder || undefined}>Add a language to translate these questions.</Nothing>;

  const missing = missingTranslations(def, lang).length; const name = languageName(lang);
  const review = detail.reviews?.[lang];
  const setWord = (key: string, value: string) => mutate((draft) => { const words = { ...draft.words?.[lang] }; if (value) words[key] = value; else delete words[key]; draft.words = { ...draft.words, [lang]: words }; });
  const fromOthers = wordsNeeded(def).filter((k) => known.data?.[k] && !def.words?.[lang]?.[k]?.trim());
  const remove = () => modal.confirm({ title: `Remove ${name}?`, content: `The ${name} wording of this form is deleted from the draft. Undo brings it back.`, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => mutate((draft) => {
    draft.languages = draft.languages.filter((l) => l !== lang); for (const t of textsOf(draft)) t.set(withText(t.value, lang, '')); if (draft.words) delete draft.words[lang];
  }) });
  const upload = async (file: File) => {
    try {
      const body = new FormData(); body.append('file', file, file.name);
      const came = await api<Came>('/api/forms/translation-file', { method: 'POST', body });
      const have = new Set(texts.map((t) => t.id)); const fits = Object.keys(came.texts).filter((id) => have.has(id)).length;
      mutate((draft) => {
        if (!draft.languages.includes(came.lang)) draft.languages = [...draft.languages, came.lang];
        for (const t of textsOf(draft)) if (came.texts[t.id]) t.set(withText(t.value, came.lang, came.texts[t.id]!));
        if (came.lang !== 'es') draft.words = { ...draft.words, [came.lang]: { ...draft.words?.[came.lang], ...came.words } };
      });
      setPicked(came.lang);
      const lost = Object.keys(came.texts).length - fits;
      const notes = [lost > 0 && `${count(lost, 'text')} no longer on this form ${lost === 1 ? 'was' : 'were'} left out.`, came.dropped.length > 0 && `Left out because {n} is missing: ${came.dropped.join('; ')}`].filter(Boolean).join(' ');
      if (notes) modal.info({ title: `${count(fits, 'text')} added in ${languageName(came.lang)}`, content: notes }); else message.success(`${count(fits, 'text')} added in ${languageName(came.lang)}`);
    } catch (e) { message.error(errorText(e)); }
  };
  const rows = texts.map((t) => ({ id: t.id, where: t.where, en: tr(t.value, 'en'), value: typeof t.value === 'string' ? '' : t.value[lang] ?? '', save: (v: string) => mutate((draft) => { const x = textsOf(draft).find((y) => y.id === t.id); x?.set(withText(x.value, lang, v)); }) }));
  const buttons = lang === 'es' ? [] : wordsNeeded(def).map((key) => ({ id: `word:${key}`, where: 'Button or message', en: FORM_WORDS[key]!.en, value: def.words?.[lang]?.[key] ?? '', save: (v: string) => setWord(key, v) }));
  const part = (title: string, list: typeof rows) => {
    const shown = onlyMissing ? list.filter((r) => !r.value.trim()) : list;
    return shown.length > 0 && (
      <Section title={title} count={shown.length}>
        <div className="clb-tr">
          <div className="clb-tr-head l-quiet" aria-hidden><span>English</span><span>{name}</span></div>
          {shown.map((r) => (
            <div key={r.id} className="clb-tr-row">
              <div><small>{r.where}</small><p>{r.en}</p></div>
              <Input.TextArea aria-label={`${r.where} in ${name}: ${r.en.slice(0, 80)}`} lang={languageTag(lang)} dir={directionOf(lang)} disabled={disabled} status={r.value.trim() ? undefined : 'warning'} autoSize={{ minRows: 1, maxRows: 10 }} value={r.value} onChange={(e) => r.save(e.target.value)} />
            </div>
          ))}
        </div>
      </Section>
    );
  };
  return (
    <div className="cl-stack">
      <div className="clb-tr-bar">
        <Select aria-label="Translation" className="clb-lang" value={lang} onChange={setPicked} options={others.map((l) => ({ value: l, label: `${languageName(l)} · ${languageOwnName(l)}` }))} />
        {adder}
        <span className="ss-toolbar-spacer" />
        <Checkbox checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)}>Missing only</Checkbox>
        <Button icon={<Icon name="download" />} onClick={() => void saveNow().then((ok) => { if (ok || disabled) return download(`/api/forms/${formId}/translation-file?lang=${lang}`); }).catch((e: unknown) => void message.error(errorText(e)))}>Download for translator</Button>
        {!disabled && <Upload showUploadList={false} accept=".xlsx" beforeUpload={(file) => { void upload(file); return false; }}><Button icon={<Icon name="upload" />}>Upload translation</Button></Upload>}
        {!disabled && <MoreActions items={[{ key: 'remove', label: `Remove ${name}`, danger: true, onClick: remove }]} />}
      </div>
      <div className="clb-tr-state">
        <Status tone={missing ? 'warn' : 'good'}>{missing ? `${count(missing, 'text')} missing` : 'All texts translated'}</Status>
        <Status tone={review?.current ? 'good' : 'warn'}>{review?.current ? `Reviewed by ${review.reviewer}, ${formatDate(review.at)}` : review ? `Changed since ${review.reviewer} reviewed it` : 'Not reviewed'}</Status>
        {mayReview && !missing && !review?.current && <Button data-saves onClick={() => void saveNow().then((ok) => { if (ok) setOpen(true); })}>Record review</Button>}
      </div>
      <Notice of={[!disabled && fromOthers.length > 0 && { tone: 'info', title: `${count(fromOthers.length, 'button and message text')} in ${name} from your other forms`, action: <Button onClick={() => mutate((draft) => { draft.words = { ...draft.words, [lang]: { ...draft.words?.[lang], ...Object.fromEntries(fromOthers.map((k) => [k, known.data![k]!])) } }; })}>Use them</Button> }]} />
      {part('Form', rows)}
      {part('Buttons and messages', buttons)}
      {onlyMissing && !missing && <Nothing title="No missing texts" />}
      <ReviewModal open={open} lang={lang} formId={formId} onClose={() => setOpen(false)} onDone={onDone} />
    </div>
  );
}

function ReviewModal({ open, lang, formId, onClose, onDone }: { open: boolean; lang: Lang; formId: string; onClose: () => void; onDone: (next: FormDetail) => void }) {
  const { message } = App.useApp();
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  const label = `Translator who reviewed the ${languageName(lang)}`;
  return (
    <Modal title="Record translator review" open={open} onCancel={onClose} okText="Record review" confirmLoading={busy} destroyOnHidden okButtonProps={{ disabled: name.trim().length < 3 }}
      onOk={async () => { setBusy(true); try { onDone(await act<FormDetail>('record_translator_review', { form_id: formId, language: lang, reviewer: name.trim() })); message.success('Review recorded'); setName(''); onClose(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } }}>
      <Form layout="vertical" component="div"><Form.Item label={label} extra="A later change to the wording needs a new review."><Input aria-label={label} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Form.Item></Form>
    </Modal>
  );
}
