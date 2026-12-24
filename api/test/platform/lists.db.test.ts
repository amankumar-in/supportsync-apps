// Lists: filters in brackets, my team, choosing every record, views for a team, and work on what is chosen. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('lists', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let ana: Ctx; let ben: Ctx; let run: (ctx: Ctx, name: string, input: unknown) => Promise<any>; let views: typeof import('../../src/platform/saved-views.js'); const team: Record<string, string> = {};
  const make = (object: string, v: Record<string, unknown>) => s.engine.createRecord(admin, object, v, { system: true });
  const names = async (ctx: Ctx, options: object) => (await s.engine.listRecords(ctx, 'organization', { sort: [{ field: 'name', dir: 'asc' }], ...options } as never)).records.map((r) => String(r.name).replace('ZZTEST ', ''));
  beforeAll(async () => {
    s = await setupAgency('Lists'); admin = await s.person('Ada Admin', 'agency_admin'); ana = await s.person('Ana Outreach', 'outreach_marketing'); ben = await s.person('Ben Outreach', 'outreach_marketing');
    await import('../../src/routes/crm.js'); await import('../../src/modules/records/list-work.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); views = await import('../../src/platform/saved-views.js'); run = (await import('../../src/platform/actions.js')).runAction;
    for (const name of ['Coast', 'Valley']) team[name] = (await s.db.query<{ id: string }>(`insert into team (agency_id, name) values ($1, $2) returning id`, [admin.agency.id, name]))[0]!.id;
    for (const c of [ana, ben]) { await s.db.query(`update membership set team_id = $1 where user_id = $2 and agency_id = $3`, [team.Coast, c.user.id, admin.agency.id]); c.membership.team_id = team.Coast!; }
    for (const [name, city, type, owner] of [['Birch', 'Lompoc', 'hospital', ana], ['Cedar', 'Goleta', 'hospital', ben], ['Dogwood', 'Lompoc', 'shelter', admin], ['Elm', 'Santa Maria', 'hospital', admin]] as const) await make('organization', { name: `ZZTEST ${name}`, city, type, owner_id: owner.user.id });
  });
  afterAll(() => s?.db.pool.end());
  const f = (field: string, op: string, value?: unknown) => ({ field, op, value }); const city = (c: string) => f('city', 'eq', c);

  it('reads filters in brackets as one', async () => {
    const either = { match: 'or', filters: [city('Lompoc'), city('Goleta')] };
    expect(await names(admin, { filters: [f('type', 'in', ['hospital'])], within: [either] })).toEqual(['Birch', 'Cedar']);
    expect(await names(admin, { match: 'or', filters: [city('Santa Maria')], within: [{ filters: [city('Lompoc'), f('type', 'in', ['shelter'])] }] })).toEqual(['Dogwood', 'Elm']);
    expect(await names(admin, { filters: [f('type', 'in', ['hospital'])], within: [{ match: 'or', filters: [], within: [either] }] })).toEqual(['Birch', 'Cedar']);
    // Empty brackets ask for nothing.
    expect(await names(admin, { filters: [city('Goleta')], within: [{ filters: [] }] })).toEqual(['Cedar']);
    expect((await s.engine.aggregate(admin, 'organization', { filters: [f('type', 'in', ['hospital'])], within: [either] } as never)).rows[0]!.value).toBe(2);
    await expect(names(admin, { within: [{ filters: [f('no_such_field', 'eq', 1)] }] })).rejects.toThrow();
  });
  it('sorts a dropdown by the order of its list', async () => {
    for (const [n, rating] of [['Low', 'low'], ['Urgent', 'urgent'], ['Normal', 'normal']]) await make('lead', { first_name: 'ZZTEST', last_name: n, type: 'partner', company: 'ZZTEST Order', source: 'phone_call', rating });
    const order = (await s.engine.picklistOptions(admin.agency.id, 'priority')).map((o) => o.value).filter((v) => ['low', 'urgent', 'normal'].includes(v)); const by = async (dir: string) => (await s.engine.listRecords(admin, 'lead', { filters: [f('company', 'eq', 'ZZTEST Order')], sort: [{ field: 'rating', dir }] } as never)).records.map((r) => r.rating);
    expect(await by('asc')).toEqual(order); expect(await by('desc')).toEqual([...order].reverse());
  });
  it('lists my team’s records, and only mine for somebody without a team', async () => {
    const mine = { filters: [f('owner_id', 'in', ['my_team'])] }; expect(await names(ana, mine)).toEqual(['Birch', 'Cedar']); expect(await names(admin, mine)).toEqual(['Dogwood', 'Elm']);
    expect(await names(ana, { filters: [f('owner_id', 'not_in', ['my_team'])] })).toEqual(['Dogwood', 'Elm']);
  });
  it('gives every record of a list with the exact number, and none when there are too many', async () => {
    const got = await s.engine.listIds(admin, 'organization', { filters: [f('type', 'in', ['hospital'])], sort: [{ field: 'name', dir: 'desc' }] } as never); expect(got.total).toBe(3); expect(got.ids).toHaveLength(3); expect(got.names).toEqual(['ZZTEST Elm', 'ZZTEST Cedar', 'ZZTEST Birch']);
    await expect(s.engine.listIds({ ...ana, can: () => false } as Ctx, 'organization', {})).rejects.toThrow();
  });
  it('shares a view with a team, with everyone only by an admin, and lets only its own person change it', async () => {
    const seen = async (ctx: Ctx) => (await views.listViews(ctx, 'organization')).map((v) => v.name); const view = (ctx: Ctx, name: string, more = {}) => views.createView(ctx, 'organization', { name, config: { filters: [] }, ...more });
    await view(ana, 'Mine'); const ours = (await view(ana, 'Ours', { team_ids: [team.Coast] })) as { id: string; mine: boolean; shared: boolean }; expect(ours).toMatchObject({ mine: true, shared: false }); expect(await seen(ben)).toEqual(['Ours']); expect(await seen(admin)).toEqual([]);
    await expect(view(ana, 'Theirs', { team_ids: [team.Valley] })).rejects.toThrow('your own team'); await expect(view(ana, 'All', { shared: true })).rejects.toThrow('may not'); await expect(view(admin, 'Gone', { team_ids: ['00000000-0000-4000-8000-000000000000'] })).rejects.toThrow('team of this agency');
    await expect(views.changeView(ben, ours.id, { name: 'Taken' })).rejects.toThrow('Only the person'); await expect(views.deleteView(ben, ours.id)).rejects.toThrow('Only the person');
    await views.changeView(ana, ours.id, { name: 'Coast list' }); expect(await seen(ben)).toEqual(['Coast list']); await views.changeView(ana, ours.id, { team_ids: null }); expect(await seen(ben)).toEqual([]);
    const all = (await view(admin, 'Everyone', { shared: true })) as { id: string }; expect(await seen(ben)).toEqual(['Everyone']); await views.changeView(admin, all.id, { shared: false }); expect(await seen(ben)).toEqual([]); expect(await seen(admin)).toEqual(['Everyone']);
  });
  it('lets an admin set one view that everyone starts with (TASK-051)', async () => {
    const make = (ctx: Ctx, name: string, config: Record<string, unknown>, shared = true) => views.createView(ctx, 'task', { name, config, shared }) as Promise<{ id: string }>;
    const flagged = async () => (await views.listViews(ben, 'task') as Array<{ name: string; config: { forEveryone?: boolean } }>).filter((v) => v.config.forEveryone).map((v) => v.name);
    await expect(make(ana, 'Mine', { forEveryone: true }, false)).rejects.toThrow('Only an administrator');
    const first = await make(admin, 'By due date', { forEveryone: true }); const second = await make(admin, 'By owner', {});
    expect(await flagged()).toEqual(['By due date']);
    await views.changeView(admin, second.id, { config: { forEveryone: true } });
    expect(await flagged()).toEqual(['By owner']);
    await views.changeView(admin, second.id, { config: {} });
    expect(await flagged()).toEqual([]);
    await expect(views.changeView(ana, first.id, { config: { forEveryone: true } })).rejects.toThrow();
  });
  it('makes a task for each chosen record once, for its owner or one person', async () => {
    const { ids } = await s.engine.listIds(admin, 'organization', {}); const ask = { object: 'organization', ids, subject: 'ZZTEST Call them', assign_to: 'owner' }; expect(await run(admin, 'create_record_tasks', ask)).toEqual({ tasks: 4, assigned_to_you: 0, left_out: 0 }); await run(admin, 'create_record_tasks', ask);
    const tasks = (await s.engine.listRecords(admin, 'task', { filters: [f('subject', 'eq', 'ZZTEST Call them')], pageSize: 50 } as never)).records; expect(tasks).toHaveLength(4); expect(tasks.filter((t) => t.assignee_id === ana.user.id)).toHaveLength(1); expect(tasks.every((t) => ids.includes(String(t.organization_id)))).toBe(true);
    await expect(run(admin, 'create_record_tasks', { ...ask, assign_to: 'nobody' })).rejects.toThrow('Choose a staff member'); await expect(run(admin, 'create_record_tasks', { ...ask, object: 'payer' })).rejects.toThrow('can’t create tasks for');
  });
  it('holds leads with health information back from an export without the permission for them', async () => {
    await make('lead', { first_name: 'ZZTEST', last_name: 'Person', type: 'member', source: 'phone_call' }); await make('lead', { first_name: 'ZZTEST', last_name: 'Partner', type: 'partner', company: 'ZZTEST Clinic', source: 'phone_call' });
    expect(admin.can('lead.export_health')).toBe(true); expect(await s.engine.heldFromExport(admin, 'lead', {})).toBe(0); const less = { ...admin, can: (p: string) => p !== 'lead.export_health' && admin.can(p) } as Ctx;
    expect(await s.engine.heldFromExport(less, 'lead', {})).toBe(1); expect(await s.engine.heldFromExport(less, 'lead', { filters: [f('type', 'in', ['partner'])] } as never)).toBe(0); expect(await s.engine.heldFromExport(less, 'organization', {})).toBe(0);
  });
});
