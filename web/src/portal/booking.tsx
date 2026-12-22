// A member books a visit: what for, with whom, and a time. The times are the booking page's own. Precedent: MyChart scheduling.
import { ArrowLeftOutlined, CheckCircleFilled, StarFilled, StarOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Tag } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { slotWords } from '../platform/slot-words';
import { SlotPicker, type Slot } from '../platform/SlotPicker';
import { zoneName } from '../modules/calendar/time';
import { papi } from './api';
import { usePortal } from './context';
import { Loading, Trouble } from './pages';
import { Card } from './parts';
import { say } from './say';

interface Page { page_id: string; slug: string; title: string; description: string | null; site: string | null; types: Array<{ id: string; name: string; description: string | null; minutes: number }>; staff: Array<{ id: string; name: string; favorite: boolean }> }
interface Group { id: string; title: string; topic: string | null; start: string; end: string; left: number | null; mine: string | null }
export interface Choices { on: boolean; time_zone: string; pages: Page[]; groups: Group[] }
interface Opened { agency: string; slug: string; link: string; type_id: string }

export const useChoices = () => useQuery({ queryKey: ['portal-booking'], queryFn: () => papi<Choices>('/api/portal/booking'), staleTime: 60_000 });

export function BookPage() {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const again = params.get('again');
  const q = useChoices();
  const tz = q.data?.time_zone ?? 'America/Los_Angeles';
  const [what, setWhat] = useState<{ page: Page; type: Page['types'][number] } | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ slot: Slot; requested: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useQuery({ queryKey: ['portal-book-again', again], enabled: Boolean(again) && !opened, retry: false, gcTime: 0, staleTime: Infinity, queryFn: async () => { const o = await papi<Opened>(`/api/portal/appointments/${encodeURIComponent(again!)}/again`, { json: {} }); setOpened(o); return o; } });
  if (q.isLoading || (again && first.isLoading)) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;

  const open = async (staff: string | null) => {
    setBusy(true); setProblem(null);
    try { setOpened(await papi<Opened>('/api/portal/booking/start', { json: { page_id: what!.page.page_id, appointment_type_id: what!.type.id, staff_id: staff } })); }
    catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  const base = opened ? `/api/public/booking/${opened.agency}/${opened.slug}` : '';
  const book = async () => {
    if (!slot || !opened) return;
    setBusy(true); setProblem(null);
    try {
      const r = await api<{ status: string }>(`${base}/book`, { json: { appointment_type_id: opened.type_id, start: slot.start, link: opened.link, language: lang, time_zone: tz }, headers: { 'x-language': lang } });
      setDone({ slot, requested: r.status === 'requested' });
      // The link worked once, so its open times are not asked for again.
      void client.invalidateQueries({ predicate: (x) => x.queryKey[0] !== 'portal-slots' && x.queryKey[0] !== 'portal-book-again' });
    } catch (e) { setProblem(e instanceof ApiError ? e.message : t.problem); setSlot(null); void client.invalidateQueries({ queryKey: ['portal-slots'] }); } finally { setBusy(false); }
  };
  const favorite = async (s: Page['staff'][number]) => { try { await papi(`/api/portal/booking/favorites/${encodeURIComponent(s.id)}`, { method: 'PUT', json: { on: !s.favorite } }); const fresh = (await q.refetch()).data; const page = fresh?.pages.find((p) => p.page_id === what?.page.page_id); if (page && what) setWhat({ ...what, page }); } catch (e) { void message.error(say(e, t)); } };
  const join = async (g: Group, on: boolean) => { setBusy(true); try { const r = await papi<{ waitlisted: boolean }>(`/api/portal/groups/${encodeURIComponent(g.id)}`, { method: 'PUT', json: { on } }); void message.success(on ? (r.waitlisted ? t.groupWaiting : t.groupJoined) : t.groupLeft); void client.invalidateQueries(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const back = (go: () => void) => <Button type="text" className="pt-back" icon={<ArrowLeftOutlined />} onClick={go}>{t.back}</Button>;

  if (done) {
    const w = slotWords(done.slot, tz, lang, '12h');
    return <Card><p className="pt-ok"><CheckCircleFilled /> {done.requested ? t.bookRequested : t.bookDone}</p><p className="pt-detail"><strong>{w.time}</strong><br />{w.day}</p><div className="pt-actions"><Link to="/my/appointments"><Button type="primary" size="large">{t.appointments}</Button></Link></div></Card>;
  }
  if (opened) {
    return (
      <>
        {back(() => { setOpened(null); setSlot(null); setProblem(null); if (again) navigate('/my/appointments/book', { replace: true }); })}
        <h1 className="pt-hello">{t.bookWhen}</h1>
        <p className="pt-quiet">{zoneName(tz, lang)}</p>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <SlotPicker key={opened.link} queryKey={['portal-slots', opened.link]} tz={tz} lang={lang} picked={slot} onPick={setSlot} disabled={busy}
          load={async (from, to) => (await api<{ slots: Slot[] }>(`${base}/slots?type=${opened.type_id}&from=${from}&to=${to}&link=${encodeURIComponent(opened.link)}`)).slots}
          action={<Button type="primary" size="large" disabled={!slot} loading={busy} onClick={() => void book()}>{t.bookGo}</Button>} />
      </>
    );
  }
  if (what) {
    return (
      <>
        {back(() => setWhat(null))}
        <h1 className="pt-hello">{t.bookWho}</h1>
        <Card>
          <ul className="pt-list pt-book">
            <li><Button size="large" block loading={busy} onClick={() => void open(null)}>{t.bookAnyone}</Button></li>
            {what.page.staff.map((s) => (
              <li key={s.id}><Button size="large" block disabled={busy} onClick={() => void open(s.id)}>{s.name}</Button><Button size="large" type="text" icon={s.favorite ? <StarFilled /> : <StarOutlined />} aria-pressed={s.favorite} aria-label={`${t.favorite}: ${s.name}`} onClick={() => void favorite(s)} /></li>
            ))}
          </ul>
        </Card>
      </>
    );
  }
  const groupTime = (g: Group) => { const w = slotWords(g, tz, lang, '12h'); return `${w.day}, ${w.time}`; };
  return (
    <>
      <Link to="/my/appointments" className="pt-link"><ArrowLeftOutlined /> {t.appointments}</Link>
      <h1 className="pt-hello">{t.bookWhat}</h1>
      {again && first.error && <Alert type="info" showIcon title={say(first.error, t)} className="ss-gap-bottom" />}
      {q.data.pages.map((p) => (
        <Card key={p.page_id} title={q.data.pages.length > 1 ? p.title : undefined}>
          {(p.description || p.site) && <p className="pt-quiet">{[p.description, p.site].filter(Boolean).join(' · ')}</p>}
          <ul className="pt-list pt-book">{p.types.map((x) => (
            <li key={x.id}><button type="button" className="pt-choice" onClick={() => { const next = { page: p, type: x }; setWhat(next); }}><strong>{x.name}</strong><span>{x.minutes} {t.minutesWord}{x.description ? ` · ${x.description}` : ''}</span></button></li>
          ))}</ul>
        </Card>
      ))}
      {q.data.groups.length > 0 && (
        <>
          <h2 className="pt-section">{t.groups}</h2>
          {q.data.groups.map((g) => (
            <Card key={g.id}>
              <p className="pt-detail"><strong>{g.title}</strong>{g.topic ? <><br />{g.topic}</> : null}<br />{groupTime(g)}</p>
              {g.mine && <Tag color={g.mine === 'waitlisted' ? 'gold' : 'green'} variant="filled">{g.mine === 'waitlisted' ? t.groupWaiting : t.groupJoined}</Tag>}
              {!g.mine && g.left !== null && <p className="pt-quiet">{g.left ? t.placesLeft(g.left) : t.groupFull}</p>}
              <div className="pt-actions"><Button size="large" type={g.mine ? 'default' : 'primary'} disabled={busy} onClick={() => void join(g, !g.mine)}>{g.mine ? t.groupLeave : g.left === 0 ? t.groupWait : t.groupJoin}</Button></div>
            </Card>
          ))}
        </>
      )}
    </>
  );
}
