// One coverage: the few figures people look for, every detail with where it comes from, and the panel that shows a coverage that is not the first one.
import { Button, Drawer } from 'antd';
import type { ReactNode } from 'react';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Facts, Figures, Status, type Figure } from '../../ui/Page';
import { CardThumbs } from '../cards/CardThumbs';
import type { MemberCard } from '../cards/data';
import { Term } from '../help/PlaceHelp';
import { CodeWords } from './CodeWords';
import { coverageName, paysWords, ResultTextTag } from './shared';
import type { CoverageRow } from './types';

const none = (v: unknown) => v === null || v === undefined || v === '';
/** Whether it is active and since when that is known, the number on the card, who pays when, and what the member pays. */
export function CoverageFigures({ c, open }: { c: CoverageRow; open: (id: string) => void }) {
  const tag = c.last_verified_result ? <ResultTextTag text={c.last_verified_result} /> : <Status tone="warn">Not checked</Status>;
  const items: Array<Figure | false> = [
    { key: 'state', label: 'Coverage', value: c.last_check_id ? <button type="button" className="mm-plain" aria-label={`Read the answer: ${c.last_verified_result}`} onClick={() => open(c.last_check_id!)}>{tag}</button> : tag, note: c.last_verified_on ? `Checked ${formatDate(c.last_verified_on)}` : 'No answer on file' },
    { key: 'id', label: 'Member ID', value: c.member_number_text || <Status tone="warn">Missing</Status>, note: c.group_number ? `Group ${c.group_number}` : undefined },
    { key: 'since', label: 'Since', value: formatDate(c.effective_date) || 'Not stated', note: c.end_date ? `Until ${formatDate(c.end_date)}` : undefined },
    { key: 'rank', label: 'Order', value: paysWords(c.rank) },
    !none(c.share_of_cost) && { key: 'share', label: <Term of="share" />, value: Number(c.share_of_cost) === 0 ? 'None' : formatMoney(c.share_of_cost), note: Number(c.share_of_cost) === 0 ? undefined : 'A month' },
    (c.no_copay === true || !none(c.copay)) && { key: 'copay', label: 'Copay', value: c.no_copay ? 'None' : formatMoney(c.copay), note: c.no_copay ? undefined : 'A visit' },
  ];
  return <><Figures label={coverageName(c)} items={items.filter((x): x is Figure => Boolean(x))} />{c.imported_unverified && <p className="mm-line"><Status tone="warn">Imported, not verified</Status> Taken over from another system. Check it before you bill.</p>}</>;
}

/** Every detail with where it comes from: a payer's answer opens its check, a typed value names the person. */
export function CoverageDetails({ c, open }: { c: CoverageRow; open: (id: string) => void }) {
  const { meta } = useMeta(); const county = (value: string) => meta.picklists.find((l) => l.key === 'county_ca')?.options.find((o) => o.value === value)?.label ?? value;
  const line = (label: ReactNode, value: ReactNode, field?: string): Array<[ReactNode, ReactNode]> => {
    if (none(value)) return []; const fact = field ? c.payer_facts?.[field] : undefined; const from = fact && `${fact.source}, ${formatDate(fact.on)}`;
    return [[label, <>{value}{fact && <small className="mm-from">{fact.check_id ? <button type="button" className="mm-plain" onClick={() => open(fact.check_id!)}>{from}</button> : from}</small>}</>]];
  };
  const money = (v: number | null | undefined) => (none(v) ? null : formatMoney(v)); const range = (a?: string | null, b?: string | null) => (a ? `${formatDate(a)} to ${formatDate(b) || 'no end date'}` : null);
  return <Facts items={[
    ...line('Plan', c.plan_name), ...line('Member ID', c.member_number_text || <Status tone="warn">Missing</Status>), ...line('Group number', c.group_number), ...line('Coverage dates', `${formatDate(c.effective_date) || 'No start date'} to ${formatDate(c.end_date) || 'no end date'}`), ...line('Subscriber', c.subscriber_name),
    ...line('Aid code', c.aid_code ? <CodeWords set="medi_cal_aid" code={c.aid_code} /> : null, 'aid_code'), ...line('County', c.county ? county(c.county) : null, 'county'), ...line('Managed care plan', c.managed_care_plan, 'managed_care_plan'), ...line(<Term of="share" />, c.share_of_cost ? money(c.share_of_cost) : null, 'share_of_cost'), ...line('Other health coverage code', c.ohc_code ? <CodeWords set="medi_cal_ohc" code={c.ohc_code} /> : null, 'ohc_code'), ...line('Card issued', formatDate(c.card_issue_date), 'card_issue_date'), ...line('State eligibility verified', formatDate(c.state_verified_on)), ...line('Plan enrollment verified', formatDate(c.plan_verified_on)),
    ...line('Medicare Part A', range(c.part_a_start, c.part_a_end), 'part_a_start'), ...line('Medicare Part B', range(c.part_b_start, c.part_b_end), 'part_b_start'), ...line('Medicare Advantage', [c.advantage_plan, c.advantage_contract, c.advantage_start ? `from ${formatDate(c.advantage_start)}${c.advantage_end ? ` to ${formatDate(c.advantage_end)}` : ''}` : null].filter(Boolean).join(', '), 'advantage_plan'), ...line('Part D plan', c.part_d_plan, 'part_d_plan'), ...line('Qualified Medicare Beneficiary', range(c.qmb_from, c.qmb_to), 'qmb_from'), ...line('Primary before Medicare', c.medicare_secondary ? 'Another payer pays first' : null), ...line('Secondary payer questions', c.msp_answered_on ? `Answered ${formatDate(c.msp_answered_on)} by ${c.msp_answers?.answered_by ?? ''}` : null),
    ...(c.no_copay ? line('Copay', 'No copay') : line('Copay', money(c.copay), 'copay')), ...line('Deductible', money(c.deductible), 'deductible'), ...line('Coinsurance', none(c.coinsurance_pct) ? null : `${c.coinsurance_pct}%`, 'coinsurance_pct'),
  ]} />;
}

export function CoverageDrawer({ c, live, card, open, menu, onEdit, onClose }: { c: CoverageRow; live: boolean; card?: MemberCard; open: (id: string) => void; menu: ReactNode; onEdit?: () => void; onClose: () => void }) {
  return (
    <Drawer open size={640} title={coverageName(c)} onClose={onClose} extra={<div className="mm-row">{menu}{onEdit && <Button onClick={onEdit}>Edit</Button>}</div>}>
      <div className="mm-stack">
        {!live && <p className="mm-line"><Status tone="none">Not in force today</Status></p>}
        <CoverageFigures c={c} open={open} />
        {card && <CardThumbs card={card} />}
        <CoverageDetails c={c} open={open} />
      </div>
    </Drawer>
  );
}
