// The languages a form exists in, each by its own name, so that a reader finds theirs.
import { Select } from 'antd';
import { Icon } from '../../ui/Icon';
import { languageName, languageOwnName, type Lang } from './forms-eval';

export function LanguageChoice({ langs, value, onChange, own = true, label = 'Language' }: { langs: readonly Lang[]; value: Lang; onChange: (lang: Lang) => void; /** Their own names for the reader; English names for staff. */ own?: boolean; label?: string }) {
  if (langs.length < 2) return null;
  return <Select aria-label={label} className="cl-lang" popupMatchSelectWidth={false} prefix={<Icon name="globe" />} value={value} onChange={onChange} options={langs.map((l) => ({ value: l, label: own ? languageOwnName(l) : languageName(l) }))} />;
}
