// Routes of the console's Demos pages, and the one the public website posts its forms to.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { consoleAudit, requireOperator } from '../access.js';
import { openRequest } from '../tenants/requests.js';
import * as demos from './demos.js';
import { takeWebsiteMessage, websiteMessage } from './website.js';

const id = z.object({ id: z.string().uuid() });
const staff = z.string().min(1).max(60);
const instant = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time.');
const block = z.object({ start: time, end: time }).refine((b) => b.end > b.start, 'The end comes after the start.');
const weekday = z.array(block).max(4).optional();

export async function demoRoutes(app: FastifyInstance) {
  app.post('/api/public/website/messages', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (request, reply) => {
    const made = await takeWebsiteMessage(websiteMessage.parse(request.body), request.ip);
    return reply.code(made ? 201 : 200).send({ ok: true });
  });

  const work = <T,>(request: Parameters<typeof requireOperator>[0], run: (sales: demos.Sales, operator: Awaited<ReturnType<typeof requireOperator>>) => Promise<T>, key = 'sales.work') =>
    requireOperator(request, key).then((operator) => demos.inSales(operator, (sales) => run(sales, operator)));
  /** A change, written to the console's audit trail without a name. */
  const change = (request: Parameters<typeof requireOperator>[0], action: string, summary: string, target: string | null, run: (sales: demos.Sales) => Promise<unknown>, key = 'sales.work') =>
    requireOperator(request, key).then(async (operator) => {
      await demos.inSales(operator, run);
      // Written outside the sales workspace: the console's trail belongs to no agency.
      await consoleAudit(operator, { action, area: 'sales', target, summary });
      return { ok: true };
    });

  app.get('/api/console/demos', async (request) => {
    const { tab } = z.object({ tab: z.enum(['upcoming', 'past', 'requests', 'answered']).default('upcoming') }).parse(request.query);
    return work(request, async (sales) => ({
      time_zone: sales.company.timezone, waiting: await demos.openCount(sales),
      demos: tab === 'upcoming' || tab === 'past' ? await demos.listDemos(sales, tab) : [],
      messages: tab === 'requests' ? await demos.listMessages(sales, 'open') : tab === 'answered' ? await demos.listMessages(sales, 'answered') : [],
      people: await demos.people(sales), reasons: await demos.cancelReasons(sales), types: (await demos.settings(sales)).types.filter((t) => t.offered),
    }));
  });
  app.get('/api/console/demos/slots', async (request) => {
    const q = z.object({ demo_id: z.string().uuid().optional(), type_id: z.string().uuid().optional(), staff_id: staff.optional(), from: z.string().max(40).optional(), to: z.string().max(40).optional() }).parse(request.query);
    return work(request, (sales) => demos.freeSlots(sales, q));
  });
  app.post('/api/console/demos/enter', async (request) => work(request, (sales, operator) => demos.enterSales(sales, operator)));
  app.post('/api/console/demos', async (request) => {
    const body = z.object({ type_id: z.string().uuid().optional(), start: instant, staff_id: staff.optional(), first_name: z.string().trim().min(1, 'Enter a first name.').max(80), last_name: z.string().max(80).optional(), email: z.string().trim().email('Enter an email address.').max(200), phone: z.string().max(30).optional(), organization: z.string().max(200).optional(), message_id: z.string().uuid().optional(), language: z.enum(['en', 'es']).optional() }).parse(request.body);
    return change(request, 'demo.book', 'Demo booked for a visitor', null, (sales) => demos.bookFor(sales, body, request.ip));
  });
  app.post('/api/console/demos/:id/mark', async (request) => {
    const { id: demo } = id.parse(request.params); const { as } = z.object({ as: z.enum(['confirm', 'held', 'missed']) }).parse(request.body);
    return change(request, `demo.${as}`, as === 'confirm' ? 'Demo confirmed' : as === 'held' ? 'Demo marked as held' : 'Demo marked as missed', demo, (sales) => demos.markDemo(sales, demo, as));
  });
  app.post('/api/console/demos/:id/move', async (request) => {
    const { id: demo } = id.parse(request.params); const body = z.object({ start: instant, staff_id: staff.optional() }).parse(request.body);
    return change(request, 'demo.move', 'Demo moved', demo, (sales) => demos.moveDemo(sales, demo, body));
  });
  app.post('/api/console/demos/:id/reassign', async (request) => {
    const { id: demo } = id.parse(request.params); const body = z.object({ staff_id: staff }).parse(request.body);
    return change(request, 'demo.reassign', 'Demo given to another person', demo, (sales) => demos.reassignDemo(sales, demo, body.staff_id));
  });
  app.post('/api/console/demos/:id/cancel', async (request) => {
    const { id: demo } = id.parse(request.params); const body = z.object({ by: z.enum(['us', 'them']), reason: z.string().min(1, 'Choose a reason.').max(80), note: z.string().max(1000).nullable().optional() }).parse(request.body);
    return change(request, 'demo.cancel', 'Demo canceled', demo, (sales) => demos.cancelDemo(sales, demo, body));
  });
  app.post('/api/console/demos/:id/agency', async (request) => {
    const { id: demo } = id.parse(request.params);
    await requireOperator(request, 'tenants.manage');
    const operator = await requireOperator(request, 'sales.work');
    const opportunityId = await demos.inSales(operator, (sales) => demos.demoOpportunity(sales, demo));
    return { request_id: await openRequest('demo', { opportunityId }, { id: operator.user.id, name: operator.user.name }) };
  });
  app.post('/api/console/demos/messages/:id/answered', async (request) => {
    const { id: message } = id.parse(request.params);
    return change(request, 'demo.answered', 'Website message marked as answered', message, (sales) => demos.markAnswered(sales, message));
  });

  app.get('/api/console/demo-hours', async (request) => work(request, (sales) => demos.settings(sales)));
  app.put('/api/console/demo-hours', async (request) => {
    const body = z.object({
      open: z.boolean(), notice_hours: z.number().int().min(0).max(720), days_ahead: z.number().int().min(1).max(365), every_minutes: z.number().int().refine((n) => [15, 20, 30, 45, 60].includes(n), 'Choose how often times are offered.'),
      gap_before: z.number().int().min(0).max(240), gap_after: z.number().int().min(0).max(240), max_per_day: z.number().int().min(1).max(50).nullable(), hosts: z.array(staff).max(50),
      types: z.array(z.object({ id: z.string().uuid(), minutes: z.number().int().min(10).max(240), offered: z.boolean() })).max(20),
    }).parse(request.body);
    return change(request, 'demo.rules', 'Demo booking rules changed', null, (sales) => demos.saveRules(sales, body), 'sales.settings');
  });
  app.put('/api/console/demo-hours/people/:staff', async (request) => {
    const who = staff.parse((request.params as { staff: string }).staff);
    const hours = z.object({ mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: weekday, sun: weekday }).parse((request.body as { hours?: unknown })?.hours ?? {});
    return change(request, 'demo.hours', 'Demo hours of a person changed', who, (sales) => demos.saveHours(sales, who, hours), 'sales.settings');
  });
  app.post('/api/console/demo-hours/days-off', async (request) => {
    const body = z.object({ date: day, staff_id: staff.nullable().optional(), name: z.string().max(120).nullable().optional() }).parse(request.body);
    return change(request, 'demo.day_off', 'Day without demos added', body.date, (sales) => demos.addDayOff(sales, body), 'sales.settings');
  });
  app.delete('/api/console/demo-hours/days-off/:id', async (request) => {
    const { id: off } = id.parse(request.params);
    return change(request, 'demo.day_off', 'Day without demos removed', off, (sales) => demos.removeDayOff(sales, off), 'sales.settings');
  });
}
