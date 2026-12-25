import { z } from 'zod';

const list = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4310),
  HOST: z.string().default('0.0.0.0'),
  /** The account that owns the tables. Used at start-up only (db/owner.ts). */
  DATABASE_URL: z.string().min(1),
  /** The application's own account, for a host where the owner may not make one (db/accounts.ts). Usually empty. */
  /** Connections of the application account. A save needs one and never a second, so one is enough for the product to work (test/platform/one-connection.db.test.ts). */
  DATABASE_POOL: z.coerce.number().int().min(1).max(100).default(20),
  DATABASE_APP_URL: z.string().min(1).optional(),
  /** Seconds the database may work on one question that a person waits for, and on one of a background job, before it stops it (db/client.ts). 0 is no limit. */
  DATABASE_REQUEST_SECONDS: z.coerce.number().int().min(0).max(3600).default(30),
  DATABASE_WORK_SECONDS: z.coerce.number().int().min(0).max(86_400).default(900),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  /** Only at the start after the one above was replaced (auth/secret-change.ts). */
  BETTER_AUTH_SECRET_OLD: z.string().min(32).optional(),
  BETTER_AUTH_URL: z.url(),
  /** Minutes a member's or helper's proof of who they are lasts before signing, sending records out or changing how to reach them. */
  STEP_UP_MINUTES: z.coerce.number().int().min(5).max(720).default(30),
  /** SupportSync's own website and address for questions, at the foot of the emails that are about SupportSync itself. Without them the foot is left out. */
  PUBLIC_SITE_URL: z.url().optional(), PUBLIC_SITE_EMAIL: z.email().optional(),
  WEB_ORIGINS: list('http://localhost:5183'),
  /** The private R2 bucket with the videos of the learning site (modules/learning). */
  LEARNING_R2_ACCOUNT_ID: z.string().optional(), LEARNING_R2_BUCKET: z.string().optional(), LEARNING_R2_ACCESS_KEY_ID: z.string().optional(), LEARNING_R2_SECRET_ACCESS_KEY: z.string().optional(),
  /** Where uploaded documents are stored (a persistent volume in production). */
  UPLOAD_DIR: z.string().default('./uploads'),
  /** Email goes out through ZeptoMail (Zoho). All three are needed; without them email is recorded in the outbox only. The address differs by region. */
  ZEPTOMAIL_TOKEN: z.string().optional(),
  ZEPTOMAIL_API_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /** The authentication key of the agent's webhooks: notices of delivery, bounces and complaints are refused without it. */
  ZEPTOMAIL_WEBHOOK_KEY: z.string().optional(),
  /** Addresses that a demo or practice agency may really email, separated by commas. Everyone else stays simulated. */
  MAIL_TEST_RECIPIENTS: z.string().optional(),
  /** Incoming email only (Resend's receiving service): ZeptoMail sends and does not receive. */
  RESEND_API_KEY: z.string().optional(),
  /** How eligibility checks (X12 270/271) leave the system: simulator, or a real connection configured per payer. */
  ELIGIBILITY_TRANSPORT: z.enum(['simulator', 'stedi', 'caqh_core']).default('simulator'),
  STEDI_API_KEY: z.string().optional(),
  // Speech to text on the agency's own hardware (speech/server.py). Both are needed; without them it is not offered.
  SPEECH_URL: z.string().url().optional(),
  /** The virus check on our own server, such as tcp://127.0.0.1:3310 (ClamAV). Without it files are kept and marked “Not scanned”. */
  CLAMAV_URL: z.string().regex(/^tcp:\/\/[^/]+:\d+$/).optional(),
  // Drive times on the day route: a Nominatim-style address finder and an OSRM-style router, both run by the host.
  GEOCODE_URL: z.string().url().optional(),
  ROUTE_SERVICE_URL: z.string().url().optional(),
  SPEECH_TOKEN: z.string().min(16).optional(),
  /** The account that becomes the first SupportSync Operator. Read only while there is none. */
  PLATFORM_ADMIN_EMAIL: z.email().optional(),
  /** Adds one Operator with the named permissions when nobody who could do it can sign in (platform-console/server-operator.ts): "email=permission,permission". */
  OPERATOR_GRANT: z.string().max(500).optional(),
  /** Takes one Operator off, once; never the last administrator (platform-console/server-operator.ts): the account's email. */
  OPERATOR_REMOVE: z.string().max(500).optional(),
  /** Who gives demos and their first weekly hours, set once while nobody has set any (platform-console/server-demo-hours.ts). */
  DEMO_HOURS: z.string().max(1000).optional(),
  /** The assistant (modules/assistant/provider.ts). Without a key, or with ASSISTANT_ON=false, it is off everywhere. */
  DEEPSEEK_API_KEY: z.string().min(1).optional(), DEEPSEEK_BASE_URL: z.url().default('https://api.deepseek.com'), ASSISTANT_MODEL: z.string().default('deepseek-flash'), ASSISTANT_ON: z.stringbool().default(true),
  /** True only when a signed agreement covers member data at the provider. Until then the assistant works for agencies with fictional records only. */
  ASSISTANT_APPROVED_FOR_PHI: z.stringbool().default(false),
  DISABLE_JOBS: z.stringbool().optional(),
});

export type Env = z.infer<typeof schema>;
export const env: Env = schema.parse(process.env);
