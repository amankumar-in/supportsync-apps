// Payment history with receipts to save, a superbill for the member's own insurer, and a payment plan with its saved cards
// (PORT-207, 208, 210). Precedent: MyChart's Billing: statements and receipts to download, and a payment plan set up and
// stopped by the person themself. Card numbers are only ever typed on the processor's own page. The words of the plan
// agreement exist in English only until a named translator has done them, so they are shown in English and say so.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Modal, Radio } from 'antd';
import { useState } from 'react';
import { BirthDate } from '../platform/BirthDate';
import { papi, portalDownload } from './api';
import { longDate, usePortal } from './context';
import { Card } from './parts';
import { say } from './say';

const dollars = (value: number) => `$${value.toFixed(2)}`;
/** The processor names a saved card in English: "Visa ending 4242". */
const cardName = (label: string, lang: string) => (lang === 'es' ? label.replace(/^Test card/, 'Tarjeta de prueba').replace(/ ending (\d+)$/, ' que termina en $1') : label);
type Frequency = 'weekly' | 'biweekly' | 'monthly';
interface PlanView {
  can_start: boolean; balance: number; limits: { min_payment: number; max_months: number; min_total: number }; test: boolean; card_consent: string;
  cards: Array<{ id: string; label: string }>;
  plan: { id: string; number: string; total: number; paid: number; installment: number; frequency: Frequency; next_due: string | null; status: string; card: string | null; consent_text: string | null } | null;
}
interface Course { total: number; payments: number; last: string; consent_text: string }

export function useFile() {
  const { t } = usePortal(); const { message } = App.useApp();
  return (path: string) => void portalDownload(path).catch((e: unknown) => void message.error(say(e, t)));
}

export function Receipts({ receipts }: { receipts: Array<{ id: string; number: string; date: string; amount: number }> }) {
  const { t, lang } = usePortal(); const file = useFile();
  return (
    <Card title={t.receipts}>
      {receipts.length ? <ul className="pt-bill-list">{receipts.map((r) => (
        <li key={r.id}><span>{longDate(r.date, lang)} · {r.number}</span><strong>{dollars(r.amount)}</strong>
          <Button size="large" onClick={() => file(`/api/portal/billing/receipts/${r.id}/pdf`)} aria-label={`${t.saveReceipt} ${r.number}`}>{t.saveReceipt}</Button></li>
      ))}</ul> : <p className="pt-quiet">{t.noReceipts}</p>}
    </Card>
  );
}

export function Superbill() {
  const { t, lang } = usePortal(); const file = useFile();
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  return (
    <Card>
      <details className="pt-fold">
      <summary>{t.superbill}</summary>
      <p>{t.superbillWhy}</p>
      <label className="pt-label">{t.fromDate}</label><BirthDate lang={lang} value={from} onChange={setFrom} />
      <label className="pt-label">{t.toDate}</label><BirthDate lang={lang} value={to} onChange={setTo} />
      <Button size="large" block className="pt-gate-alt" disabled={!from || !to} onClick={() => file(`/api/portal/billing/superbill?from=${from}&to=${to}`)}>{t.superbillSave}</Button>
      </details>
    </Card>
  );
}

/** The English words of an agreement, said to be English to a Spanish reader. */
function Agreement({ text }: { text: string }) {
  const { t, lang } = usePortal();
  return <>{lang === 'es' && <p className="pt-meta">{t.onlyEnglishWords}</p>}<p lang="en" className="pt-terms">{text}</p></>;
}

export const usePlan = () => useQuery({ queryKey: ['portal-plan'], queryFn: () => papi<PlanView>('/api/portal/billing/plan'), retry: false });

export function PaymentPlan() {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const q = usePlan();
  const [open, setOpen] = useState(false); const [amount, setAmount] = useState(''); const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [start, setStart] = useState<0 | 7 | 30>(7); const [card, setCard] = useState<string | null>(null); const [cardOk, setCardOk] = useState(false); const [agreed, setAgreed] = useState(false);
  const [course, setCourse] = useState<Course | null>(null); const [busy, setBusy] = useState(false); const [stopping, setStopping] = useState(false);
  const p = q.data;
  if (!p || (!p.plan && !p.can_start && !p.cards.length)) return null;
  const often: Record<Frequency, string> = { weekly: t.everyWeek, biweekly: t.everyTwoWeeks, monthly: t.everyMonth };
  const work = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const day = () => new Date(Date.now() + start * 86_400_000).toLocaleDateString('en-CA');
  const ask = () => ({ installment: Number(amount), frequency, start_date: day() });
  const check = () => work(async () => { setAgreed(false); setCourse(await papi<Course>('/api/portal/billing/plan/check', { json: ask() })); });
  const addCard = () => work(async () => { await papi('/api/portal/billing/plan/card', { json: { consented: true } }); setCardOk(false); await q.refetch(); });
  const method = card ?? p.cards[0]?.id ?? null;
  const begin = () => work(async () => { await papi('/api/portal/billing/plan', { json: { ...ask(), method_id: method, consented: true } }); setOpen(false); setCourse(null); void message.success(t.planStarted); await q.refetch(); });
  const stop = () => work(async () => { await papi(`/api/portal/billing/plan/${p.plan!.id}/stop`, { json: {} }); setStopping(false); void message.success(t.planStopped); await q.refetch(); });
  return (
    <>
      {(p.plan || p.can_start) && (
        <Card title={t.plan}>
          {p.plan ? (
            <>
              <p className="pt-bill-total"><span>{often[p.plan.frequency]}</span><strong>{dollars(p.plan.installment)}</strong></p>
              <p>{t.planPaid(dollars(p.plan.paid), dollars(p.plan.total))}</p>
              {p.plan.next_due && <p>{p.plan.status === 'paused' ? t.planPaused : t.planNext(longDate(p.plan.next_due, lang))}</p>}
              {p.plan.card && <p className="pt-meta">{cardName(p.plan.card, lang)}</p>}
              {p.plan.consent_text && <details className="pt-history"><summary>{t.planWords}</summary><Agreement text={p.plan.consent_text} /></details>}
              <Button size="large" block onClick={() => setStopping(true)}>{t.planStop}</Button>
              <Modal open={stopping} title={t.planStopSure} okText={t.planStop} cancelText={t.cancel} confirmLoading={busy} onCancel={() => setStopping(false)} onOk={() => void stop()}><p>{t.planStopWhat}</p></Modal>
            </>
          ) : !open ? (
            <><p>{t.planOffer(dollars(p.balance))}</p><Button size="large" block onClick={() => setOpen(true)}>{t.planSetUp}</Button></>
          ) : (
            <>
              <label className="pt-label" htmlFor="plan-amount">{t.planEach}</label>
              <Input id="plan-amount" size="large" inputMode="decimal" prefix="$" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, '')); setCourse(null); }} />
              <p className="pt-meta">{t.planLimits(dollars(p.limits.min_payment), p.limits.max_months)}</p>
              <span className="pt-label">{t.planHowOften}</span>
              <Radio.Group className="pt-choices" value={frequency} onChange={(e) => { setFrequency(e.target.value); setCourse(null); }} options={(['weekly', 'biweekly', 'monthly'] as const).map((v) => ({ value: v, label: often[v] }))} />
              <span className="pt-label">{t.planFirst}</span>
              <Radio.Group className="pt-choices" value={start} onChange={(e) => { setStart(e.target.value); setCourse(null); }} options={[{ value: 0, label: t.startToday }, { value: 7, label: t.startWeek }, { value: 30, label: t.startMonth }]} />
              <span className="pt-label">{t.planCard}</span>
              {p.cards.length ? <Radio.Group className="pt-choices" value={method} onChange={(e) => setCard(e.target.value)} options={p.cards.map((c) => ({ value: c.id, label: cardName(c.label, lang) }))} /> : (
                <>
                  <Agreement text={p.card_consent} />
                  <Checkbox checked={cardOk} onChange={(e) => setCardOk(e.target.checked)}>{t.cardAgree}</Checkbox>
                  <Button size="large" block disabled={!cardOk} loading={busy} onClick={() => void addCard()}>{t.cardAdd}</Button>
                  {p.test && <p className="pt-quiet">{t.payTest}</p>}
                </>
              )}
              {!course && <Button type="primary" size="large" block className="pt-gate-alt" disabled={!Number(amount) || !method} loading={busy} onClick={() => void check()}>{t.planSee}</Button>}
              {course && (
                <>
                  <p><strong>{t.planSum(course.payments, longDate(course.last, lang))}</strong></p>
                  <Agreement text={course.consent_text} />
                  <Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)}>{t.planAgree}</Checkbox>
                  <Button type="primary" size="large" block className="pt-gate-alt" disabled={!agreed || !method} loading={busy} onClick={() => void begin()}>{t.planStart}</Button>
                </>
              )}
              <Button type="text" size="large" block onClick={() => { setOpen(false); setCourse(null); }}>{t.cancel}</Button>
            </>
          )}
        </Card>
      )}
      {p.cards.length > 0 && <Card title={t.savedCards}><ul className="pt-bill-list">{p.cards.map((c) => <li key={c.id}><span>{cardName(c.label, lang)}</span></li>)}</ul><p className="pt-quiet">{t.cardRemoveCall}</p></Card>}
    </>
  );
}
