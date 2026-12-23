// Staff time: the clock, time cards and their approval, corrections, staff time by funding source, mileage and expenses, the
// attendance report, payroll files and settings.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { requireMember } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { discard, receive } from '../modules/documents/storage.js';
import { balances, saveAllowance } from '../modules/time/balances.js';
import * as cards from '../modules/time/cards.js';
import * as entries from '../modules/time/entries.js';
import * as money from '../modules/time/expenses.js';
import * as reports from '../modules/time/reports.js';
import * as set from '../modules/time/settings.js';
import * as staffTime from '../modules/time/staff-time.js';
import '../modules/time/tables.js';
import { runTimeJobs } from '../modules/time/work.js';
const uuid = z.uuid();
const day = z.iso.date();
const at = z.iso.datetime({ offset: true });
const person = z.string().min(1).max(80);
const words = (n) => z.string().trim().min(1).max(n);
const maybe = (n) => z.string().trim().max(n).nullish();
const place = maybe(60);
const id = (request) => uuid.parse(request.params.id);
const csv = (reply, name, text) => reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`).header('cache-control', 'no-store').send(text);
const period = z.object({ from: day, to: day, user_id: person.optional(), site_id: uuid.optional(), format: z.enum(['csv']).optional() });
const grid = z.object({ activity: words(60), funding_source_id: uuid, program_id: uuid.nullable(), cost_code: z.string().trim().max(40).nullable(), note: maybe(300).transform((v) => v || null), minutes: z.record(day, z.number().int().min(0).max(1440)) });
const expense = z.object({ type: words(60), date: day, description: words(300), from_place: maybe(200), to_place: maybe(200), miles: z.number().positive().max(2000).nullish(), amount: z.number().positive().max(100_000).nullish(), funding_source_id: uuid, program_id: uuid.nullish(), cost_code: maybe(40), calendar_event_id: maybe(120) });
let timer = null;
export async function timeRoutes(app) {
    app.addHook('onReady', async () => {
        if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer)
            return;
        timer = setInterval(() => { runTimeJobs().catch((e) => app.log.error({ error: e.message }, 'Time clock checks failed')); }, 5 * 60_000);
        timer.unref();
    });
    // The clock
    app.get('/api/time/clock', async (request) => entries.clockState(await requireMember(request)));
    app.post('/api/time/clock', async (request) => { const b = z.object({ action: z.enum(['in', 'meal_start', 'meal_end', 'out']), place, comment: maybe(500) }).strict().parse(request.body); return entries.punch(await requireMember(request), b.action, b); });
    app.post('/api/time/clock/finish', async (request) => entries.finishShift(await requireMember(request), z.object({ end_at: at, reason: words(500) }).strict().parse(request.body)));
    // Cards
    app.get('/api/time/card', async (request) => { const ctx = await requireMember(request); const q = z.object({ user: person.optional(), period: day.optional() }).parse(request.query); return cards.openCard(ctx, q.user ?? ctx.user.id, q.period); });
    app.get('/api/time/team', async (request) => cards.teamCards(await requireMember(request), z.object({ period: day.optional() }).parse(request.query).period));
    app.post('/api/time/card/submit', async (request) => { const b = z.object({ period: day, confirmed: z.boolean() }).strict().parse(request.body); await cards.submitCard(await requireMember(request), b.period, b.confirmed); return { ok: true }; });
    app.post('/api/time/card/withdraw', async (request) => { await cards.withdrawCard(await requireMember(request), z.object({ period: day }).strict().parse(request.body).period); return { ok: true }; });
    app.post('/api/time/card/approve', async (request) => {
        const ctx = await requireMember(request);
        const b = z.object({ period: day, user_ids: z.array(person).min(1).max(300), note: maybe(500) }).strict().parse(request.body);
        const failed = [];
        if (b.user_ids.length === 1) {
            await cards.approveCard(ctx, b.user_ids[0], b.period, b.note);
            return { approved: 1, failed };
        }
        for (const user of b.user_ids)
            await cards.approveCard(ctx, user, b.period, b.note).catch((e) => failed.push({ user_id: user, message: e.message }));
        return { approved: b.user_ids.length - failed.length, failed };
    });
    app.post('/api/time/card/return', async (request) => { const b = z.object({ period: day, user_id: person, note: words(500) }).strict().parse(request.body); await cards.returnCard(await requireMember(request), b.user_id, b.period, b.note); return { ok: true }; });
    app.post('/api/time/card/meal', async (request) => { await cards.decideMeal(await requireMember(request), z.object({ user_id: person, day, premium: z.boolean(), note: maybe(500) }).strict().parse(request.body)); return { ok: true }; });
    // Entries and corrections
    app.post('/api/time/entries', async (request) => entries.changeTime(await requireMember(request), z.object({ action: z.enum(['add', 'change', 'void']), entry_id: uuid.nullish(), user_id: person, day, kind: z.enum(['work', 'meal']).optional(), start_at: at.nullish(), end_at: at.nullish(), place, reason: words(500) }).strict().parse(request.body)));
    app.post('/api/time/entries/:id/comments', async (request) => { await entries.comment(await requireMember(request), id(request), z.object({ text: words(500) }).strict().parse(request.body).text); return { ok: true }; });
    app.post('/api/time/requests/:id/decide', async (request) => { await entries.decideRequest(await requireMember(request), id(request), z.object({ approve: z.boolean(), note: maybe(500) }).strict().parse(request.body)); return { ok: true }; });
    app.post('/api/time/requests/:id/withdraw', async (request) => { await entries.withdrawRequest(await requireMember(request), id(request)); return { ok: true }; });
    // Staff time
    app.get('/api/time/staff-time', async (request) => { const ctx = await requireMember(request); const q = z.object({ user: person.optional(), week: day.optional() }).parse(request.query); return staffTime.week(ctx, q.user ?? ctx.user.id, q.week); });
    app.put('/api/time/staff-time', async (request) => { const b = z.object({ week: day, rows: z.array(grid).max(60) }).strict().parse(request.body); return staffTime.saveWeek(await requireMember(request), b.week, b.rows); });
    // Time off balances
    app.get('/api/time/balances', async (request) => balances(await requireMember(request), z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }).parse(request.query).year));
    app.put('/api/time/balances', async (request) => { await saveAllowance(await requireMember(request), z.object({ user_ids: z.array(person).min(1).max(500), type: words(60), year: z.number().int().min(2000).max(2100), hours: z.number().min(0).max(8784).nullable() }).strict().parse(request.body)); return { ok: true }; });
    // Reports and files
    app.get('/api/time/attendance', async (request, reply) => { const ctx = await requireMember(request); const q = period.parse(request.query); return q.format ? csv(reply, `attendance-${q.from}-to-${q.to}.csv`, await reports.attendanceCsv(ctx, q)) : reports.attendance(ctx, q); });
    app.get('/api/time/staff-time-report', async (request, reply) => { const ctx = await requireMember(request); const q = period.parse(request.query); return q.format ? csv(reply, `staff-time-${q.from}-to-${q.to}.csv`, await reports.staffTimeCsv(ctx, q)) : reports.staffTimeReport(ctx, q); });
    app.get('/api/time/payroll', async (request) => { const ctx = await requireMember(request); const q = z.object({ period: day }).parse(request.query); const { ready, setup: _setup, ...p } = await reports.payrollPreview(ctx, q.period); return { ...p, ready: ready.map((c) => ({ user_id: c.user_id, name: c.name, ...c.totals, exported_at: c.exported_at })), files: await reports.files(ctx, 'payroll') }; });
    app.post('/api/time/payroll', async (request) => reports.makePayrollFile(await requireMember(request), z.object({ period: day }).strict().parse(request.body).period));
    app.get('/api/time/files/:id', async (request, reply) => { const f = await reports.fileOf(await requireMember(request), id(request)); return csv(reply, f.name, f.csv); });
    // Expenses
    app.get('/api/time/expenses', async (request) => money.expenses(await requireMember(request)));
    app.get('/api/time/expenses/trips', async (request) => ({ trips: await money.trips(await requireMember(request)) }));
    app.get('/api/time/expenses/files', async (request) => ({ files: await reports.files(await requireMember(request), 'expenses') }));
    app.post('/api/time/expenses/files', async (request) => { const b = z.object({ from: day, to: day }).strict().parse(request.body); return reports.makeExpenseFile(await requireMember(request), b.from, b.to); });
    app.post('/api/time/expenses', async (request, reply) => reply.code(201).send(await money.saveExpense(await requireMember(request), null, expense.strict().parse(request.body))));
    app.put('/api/time/expenses/:id', async (request) => money.saveExpense(await requireMember(request), id(request), expense.strict().parse(request.body)));
    app.delete('/api/time/expenses/:id', async (request, reply) => { await money.removeExpense(await requireMember(request), id(request)); return reply.code(204).send(); });
    app.post('/api/time/expenses/submit', async (request) => { await money.submitExpenses(await requireMember(request), z.object({ ids: z.array(uuid).min(1).max(100) }).strict().parse(request.body).ids); return { ok: true }; });
    app.post('/api/time/expenses/:id/withdraw', async (request) => { await money.withdrawExpense(await requireMember(request), id(request)); return { ok: true }; });
    app.post('/api/time/expenses/:id/decide', async (request) => { await money.decideExpense(await requireMember(request), id(request), z.object({ approve: z.boolean(), note: maybe(500), budget_line_id: uuid.nullish() }).strict().parse(request.body)); return { ok: true }; });
    app.post('/api/time/expenses/:id/receipt', async (request) => {
        const ctx = await requireMember(request);
        if (!request.isMultipart())
            throw badRequest('Choose a file.');
        const part = await request.file();
        if (!part)
            throw badRequest('Choose a file.');
        const got = await receive(part.file);
        try {
            if (got.truncated || got.size > 10 * 1024 * 1024)
                throw badRequest('This file is larger than 10 MB.');
            await money.saveReceipt(ctx, id(request), { name: part.filename || 'Receipt', data: await readFile(got.tmpPath) });
            return { ok: true };
        }
        finally {
            await discard(got);
        }
    });
    app.get('/api/time/expenses/:id/receipt', async (request, reply) => { const f = await money.receiptOf(await requireMember(request), id(request)); return reply.header('content-type', f.mime).header('content-disposition', `attachment; filename="${f.name.replace(/[^\w .-]/g, '')}"`).header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').send(f.data); });
    // Settings
    app.get('/api/time/settings', async (request) => {
        const ctx = await requireMember(request);
        if (!ctx.can('time.manage'))
            return { settings: null };
        const staff = (await set.staffRows(ctx.agency.id)).filter((s) => s.status === 'active');
        const setup = await set.setupOf(ctx.agency.id, staff.map((s) => s.user_id));
        return { settings: await set.timeSettings(ctx.agency.id), confirmable: set.CONFIRMABLE, kinds: await reports.payKinds(ctx), people: staff.map((s) => ({ name: s.name, title: s.title, supervisor_id: s.supervisor_id, ...setup.get(s.user_id) })) };
    });
    app.patch('/api/time/settings', async (request) => set.saveTimeSettings(await requireMember(request), z.object({
        on: z.boolean(), period: z.enum(['weekly', 'biweekly', 'semimonthly', 'monthly']), period_start: day.nullable(), week_start: z.number().int().min(0).max(6), overtime: z.enum(['california', 'federal', 'none']), meals: z.enum(['california', 'none']), prompt: z.boolean(), max_hours: z.number().int().min(8).max(24), staff_edit: z.boolean(),
        day_hours: z.number().min(1).max(24), holidays: z.boolean(), late_minutes: z.number().int().min(0).max(240).nullable(), codes: z.record(z.string().max(80), z.string().trim().max(40)), export_layout: z.enum(['by_kind', 'by_person']), expenses: z.boolean(), mileage: z.array(z.object({ from: day, rate: z.number().positive().max(10) })).max(50), confirm: z.object({ key: z.string().max(40), source: z.string().trim().min(3).max(300) }),
    }).partial().strict().parse(request.body)));
    app.put('/api/time/people', async (request) => { const b = z.object({ user_ids: z.array(person).min(1).max(500), clock: z.boolean().optional(), exempt: z.boolean().optional(), payroll_id: z.string().trim().max(40).nullish(), waiver_first_on: day.nullish(), waiver_second_on: day.nullish() }).strict().parse(request.body); const { user_ids, ...patch } = b; await set.savePeople(await requireMember(request), user_ids, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))); return { ok: true }; });
}
