// The questions that security questionnaires ask again and again, as the answer bank starts with them. Precedent: the standard questionnaires of the Shared Assessments (SIG) and the
// Cloud Security Alliance (CAIQ), in our own words. A text stands only where the code shows it, and the file is named beside it. It is a draft: it says "Not confirmed" and is given to
// nobody until one Operator has checked it and a second one approved it. What only a contract, a policy or a person can answer is empty on purpose. No text claims a certification.
import type { LiveKey } from './proof-live.js';

export const TOPICS = { company: 'Company and policies', access: 'Access', data: 'Data and encryption', operations: 'Operations and recovery', people: 'People', partners: 'Outside companies', incidents: 'Incidents', product: 'Product' } as const;
export type Topic = keyof typeof TOPICS;
export interface ShippedAnswer { key: string; topic: Topic; question: string; /** What the product does as found in the code. Empty: somebody has to write it. */ draft?: string; live?: LiveKey[] }

export const SHIPPED_ANSWERS: ShippedAnswer[] = [
  { key: 'certifications', topic: 'company', question: 'Which security certifications or independent audit reports do you have?' },
  { key: 'policies', topic: 'company', question: 'Do you have written security and privacy policies, and how often are they reviewed?' },
  { key: 'risk_analysis', topic: 'company', question: 'When was your last risk analysis, and who did it?' },
  { key: 'insurance', topic: 'company', question: 'Do you carry cyber liability insurance, and with what limits?' },
  { key: 'privacy_lead', topic: 'company', question: 'Who is responsible for security and privacy?' },

  // platform-console/two-step.ts (Operators), auth/policy.ts `twoStepAlways` (staff of a real agency)
  { key: 'two_step', topic: 'access', question: 'Is multi-factor authentication required?', draft: 'Yes. Staff of an agency with real records sign in with a passkey, or with a password and a second step. SupportSync’s own staff need a second step for the console as soon as it holds a real agency.', live: ['two_step'] },
  // auth/policy.ts DEFAULT_POLICY, auth/sessions.ts
  { key: 'sessions', topic: 'access', question: 'What are your password rules, and when does a session end?', draft: 'A password has at least 12 characters and cannot be one of the last 4. After 10 wrong entries sign-in is locked for 15 minutes. The screen locks after 15 minutes without use, and a session ends after 12 hours. An agency can set stricter values.' },
  // auth/sso.ts, modules/security/single-sign-on.ts
  { key: 'sso', topic: 'access', question: 'Do you support single sign-on?', draft: 'Yes. An agency can connect its own identity provider and require it for everybody.' },
  // platform/permissions.ts, platform/staff-roles.ts, platform/within.ts
  { key: 'roles', topic: 'access', question: 'How is access limited to what a person needs?', draft: 'Every person has a role that names what they may see and do, and how far: their own members, their team, their programs and sites, or all. An agency can change its roles.' },
  // platform-console/support-access.ts (first lines). It speaks of the product only: who can reach the servers and the database is not in the code.
  { key: 'support_access', topic: 'access', question: 'Can your staff see our members’ records?', draft: 'In the product, not on their own. There SupportSync staff see records only after the agency approved it, for a named reason and part of the records, for at most four hours, and they can only read. Every page they open is in the agency’s own audit trail.' },
  // modules/compliance/program.ts (access reviews of an agency)
  { key: 'access_review', topic: 'access', question: 'How often do you review who has access?', live: ['access_review'] },
  // modules/workforce/leaving.ts, platform-console/end-operator.ts
  { key: 'leavers', topic: 'access', question: 'What happens to access when somebody leaves?', draft: 'When an administrator ends a person’s access, their sessions and other ways in end at once, and their open work goes to a named person.' },

  // db/isolation.ts, db/keyring.ts
  { key: 'tenants', topic: 'data', question: 'How is one customer’s data kept apart from another’s?', draft: 'The database keeps agencies apart itself: a rule on every table with an agency’s rows shows, changes and accepts only the rows of the agency at work. Each agency also has its own encryption key.' },
  // docs/setup/encryption-keys.md; the disk is outside what the application can see, and the text says so.
  { key: 'encryption_rest', topic: 'data', question: 'Is data encrypted where it is stored?', draft: 'Files are encrypted one by one with the agency’s own key. So are Social Security numbers, member numbers, the contents of claim and eligibility files, and the words of records with a sensitive tag. The disk and the backups are encrypted by the hosting company, which its agreement has to show.' },
  { key: 'encryption_transit', topic: 'data', question: 'Is data encrypted on its way?' },
  // platform-console/processors.ts approvalProblem: `countries`
  { key: 'location', topic: 'data', question: 'Where is the data stored and processed?', draft: 'A company may handle members’ information for SupportSync only when it is approved in our register, and it is approved only if it stores and processes that information in the United States.', live: ['processors'] },
  // platform/audit-chain.ts, platform-console/access.ts
  { key: 'audit', topic: 'data', question: 'Do you keep an audit trail, and can it be changed?', draft: 'Yes. Entries can only be added. Each one carries a fingerprint of the entry before it, so a changed, removed or added entry shows, and the whole chain is checked every night.', live: ['audit_chain'] },
  // platform-console/tenants/closing.ts, tenants/deletion.ts, modules/export/agency-export.ts
  { key: 'end', topic: 'data', question: 'What happens to our data when the contract ends?', draft: 'The agency chooses in writing: all records are returned and then deleted, or deleted. One person asks for the deletion and another approves it. Records under a legal hold stay until the hold ends. A person at SupportSync signs a certificate of what was deleted.' },
  { key: 'retention', topic: 'data', question: 'How long do you keep our records?' },

  // docs/setup/recovery.md, platform-console/service.ts recordDrill
  { key: 'backups', topic: 'operations', question: 'How often do you make backups, and do you test bringing them back?', live: ['backups', 'drills'] },
  { key: 'targets', topic: 'operations', question: 'How long would it take to bring the service back, and how much data could be lost?', live: ['drills'] },
  // modules/documents/clamav.ts, documents/storage.ts: only with CLAMAV_URL
  { key: 'viruses', topic: 'operations', question: 'Are uploaded files checked for viruses?', draft: 'When the virus scanner is set up on our server, every uploaded file is checked there before it is kept, so the file does not leave our network for it. Without it, a file is kept and marked “Not scanned”.' },
  { key: 'penetration_test', topic: 'operations', question: 'When was the last penetration test, and who did it?' },
  // .github/workflows/checks.yml
  { key: 'updates', topic: 'operations', question: 'How do you find and fix weaknesses in the software you use?', draft: 'An automatic check for known weaknesses in the software that the product is built on runs with every new version, and once a week.' },

  // platform-console/operator-papers.ts, support-access.ts assertPapers
  { key: 'training', topic: 'people', question: 'Are your staff trained on privacy, and do they sign a confidentiality agreement?', draft: 'An Operator cannot change anything of an agency with real records before their training and confidentiality agreement are on record.', live: ['operators'] },
  { key: 'background', topic: 'people', question: 'Do you run background checks on your staff?' },
  // platform-console/processors.ts
  { key: 'subprocessors', topic: 'partners', question: 'Which companies process our data for you, and do they have an agreement with you?', draft: 'We keep a register of every company with what it does, where, and the agreement behind it. Every agency can read it in the product. A company that is not approved there does not receive a real member’s information.', live: ['processors'] },
  // platform-console/processors.ts approvalProblem: `no_training`, `keeps_nothing`
  { key: 'ai', topic: 'partners', question: 'Do you use artificial intelligence, and is our data used to train it?', draft: 'The product has an assistant and writing help. A company that provides them is approved only if its contract says that member information is never used for training and that nothing is kept after the answer.', live: ['processors'] },
  // platform-console/operations.ts, compliance/outages.ts tellContacts
  { key: 'incidents', topic: 'incidents', question: 'How and when do you tell us about a security incident?', live: ['incidents'] },
  // web/src/modules/accessibility/words.ts (`aim`), platform-console/barriers.ts
  { key: 'accessibility', topic: 'product', question: 'Is the product accessible to people with disabilities?', draft: 'We build it to the Web Content Accessibility Guidelines (WCAG) 2.2, level AA. Anybody can report a barrier on our accessibility page, and each report gets an owner and a day to answer by.', live: ['accessibility'] },
];
