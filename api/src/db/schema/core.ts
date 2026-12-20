// Platform tables: agencies (tenants), people's access, audit trail and each agency's own setup.
// Business records (members, referrals, claims and so on) are defined in src/objects and their
// tables are created from those definitions (see platform/ddl.ts).
import { bigserial, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { now } from '../../lib/clock.js';
import { user } from './auth.js';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => now());
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => now()).$onUpdate(() => now());

export const agency = pgTable('agency', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  legalName: text('legal_name'),
  npi: text('npi'),
  taxId: text('tax_id'),
  timezone: text('timezone').notNull().default('America/Los_Angeles'),
  phone: text('phone'),
  address: jsonb('address').$type<Record<string, string>>(),
  branding: jsonb('branding').$type<{ primaryColor?: string; logoUrl?: string; appName?: string }>().notNull().default({}),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('active'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const role = pgTable(
  'role',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    permissions: text('permissions').array().notNull().default([]),
    recordAccess: text('record_access').notNull().default('all'),
    system: boolean('system').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('role_agency_key_idx').on(t.agencyId, t.key)],
);

export const team = pgTable('team', {
  id: uuid('id').primaryKey().defaultRandom(),
  agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  leadUserId: text('lead_user_id').references(() => user.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const membership = pgTable(
  'membership',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id').notNull().references(() => role.id),
    teamId: uuid('team_id').references(() => team.id, { onDelete: 'set null' }),
    supervisorUserId: text('supervisor_user_id').references(() => user.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('active'),
    title: text('title'),
    credentials: text('credentials'),
    npi: text('npi'),
    phone: text('phone'),
    languages: text('languages').array().notNull().default([]),
    preferences: jsonb('preferences').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('membership_agency_user_idx').on(t.agencyId, t.userId), index('membership_user_idx').on(t.userId)],
);

export const invitation = pgTable('invitation', {
  id: uuid('id').primaryKey().defaultRandom(),
  agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  name: text('name'),
  roleId: uuid('role_id').notNull().references(() => role.id),
  token: text('token').notNull().unique(),
  invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Every create, change, delete, view of a protected record, export and sign-in is written here and never edited. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    agencyId: uuid('agency_id'),
    userId: text('user_id'),
    userName: text('user_name'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => now()),
    action: text('action').notNull(),
    object: text('object'),
    recordId: text('record_id'),
    recordLabel: text('record_label'),
    summary: text('summary'),
    changes: jsonb('changes').$type<Record<string, { from: unknown; to: unknown }>>(),
    reason: text('reason'),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('audit_agency_at_idx').on(t.agencyId, t.at), index('audit_record_idx').on(t.agencyId, t.object, t.recordId)],
);

/** Fields an agency added to a record type. Values live in each record's "custom" column. */
export const customField = pgTable(
  'custom_field',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    object: text('object').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    section: text('section'),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('custom_field_key_idx').on(t.agencyId, t.object, t.key)],
);

/** An agency's own version of a dropdown list (adds, renames, colours, order, retired values). */
export const picklistOverride = pgTable(
  'picklist_override',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    options: jsonb('options').$type<Array<{ value: string; label: string; color?: string; active?: boolean }>>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('picklist_override_idx').on(t.agencyId, t.key)],
);

/** An agency's changes to a record type: names, page layout, default columns, hidden or required fields. */
export const objectOverride = pgTable(
  'object_override',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    object: text('object').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('object_override_idx').on(t.agencyId, t.object)],
);

/** Saved list views: filters, columns, sort and layout (table, board, calendar). userId null means shared with the agency. */
export const savedView = pgTable(
  'saved_view',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    object: text('object').notNull(),
    name: text('name').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    position: integer('position').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('saved_view_idx').on(t.agencyId, t.object)],
);

/** The timeline on any record: notes, calls, emails, texts, meetings and system events. */
export const activity = pgTable(
  'activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    object: text('object').notNull(),
    recordId: uuid('record_id').notNull(),
    type: text('type').notNull(),
    subject: text('subject'),
    body: text('body'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    pinned: boolean('pinned').notNull().default(false),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => now()),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('activity_record_idx').on(t.agencyId, t.object, t.recordId, t.occurredAt)],
);

export const attachment = pgTable(
  'attachment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    object: text('object'),
    recordId: uuid('record_id'),
    folderId: uuid('folder_id'),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256'),
    category: text('category'),
    description: text('description'),
    sensitive: boolean('sensitive').notNull().default(false),
    version: integer('version').notNull().default(1),
    previousVersionId: uuid('previous_version_id'),
    uploadedBy: text('uploaded_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('attachment_record_idx').on(t.agencyId, t.object, t.recordId)],
);

export const notification = pgTable(
  'notification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id').notNull().references(() => agency.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('info'),
    title: text('title').notNull(),
    body: text('body'),
    link: text('link'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('notification_user_idx').on(t.agencyId, t.userId, t.createdAt)],
);

/** SupportSync's own staff (sales, onboarding, support). They work in the platform console, not inside agencies. */
export const platformAdmin = pgTable('platform_admin', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('admin'),
  createdAt: createdAt(),
});

/** Demo bookings and sales leads from the public site, worked by SupportSync's sales team. */
export const demoRequest = pgTable('demo_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  organization: text('organization').notNull(),
  role: text('role'),
  staffCount: text('staff_count'),
  programs: text('programs').array().notNull().default([]),
  plans: text('plans').array().notNull().default([]),
  currentSystem: text('current_system'),
  message: text('message'),
  preferredTime: text('preferred_time'),
  stage: text('stage').notNull().default('new'),
  ownerUserId: text('owner_user_id'),
  notes: jsonb('notes').$type<Array<{ at: string; by: string; text: string }>>().notNull().default([]),
  agencyId: uuid('agency_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
