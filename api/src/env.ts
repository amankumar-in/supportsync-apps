import { z } from 'zod';

const list = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3100),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  BETTER_AUTH_URL: z.url(),
  WEB_ORIGINS: list('http://localhost:5183'),
  /** Where uploaded documents are stored (a persistent volume in production). */
  UPLOAD_DIR: z.string().default('./uploads'),
  /** Email through Resend. Optional; without it email is recorded in the outbox only. */
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /** How eligibility checks (X12 270/271) leave the system: simulator, or a real connection configured per payer. */
  ELIGIBILITY_TRANSPORT: z.enum(['simulator', 'stedi', 'caqh_core']).default('simulator'),
  STEDI_API_KEY: z.string().optional(),
  DISABLE_JOBS: z.stringbool().optional(),
});

export type Env = z.infer<typeof schema>;
export const env: Env = schema.parse(process.env);
