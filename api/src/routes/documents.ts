// Documents and e-signature: files and folders, templates and filled forms, signature requests
// (staff and signer sides) and the ledger of what was sent. The logic lives in modules/documents.
import '../modules/documents/record-copies.js';
import '../modules/documents/read-action.js';
import '../modules/documents/misfiled.js';
import '../modules/documents/file-fields.js';
import type { FastifyInstance } from 'fastify';
import { env } from '../env.js';
import { esignRoutes } from '../modules/documents/http-esign.js';
import { fileRoutes } from '../modules/documents/http-files.js';
import { templateRoutes } from '../modules/documents/http-templates.js';
import { libraryRoutes } from '../modules/documents/http-library.js';
import { startDocumentJobs, stopDocumentJobs } from '../modules/documents/jobs.js';
import '../modules/documents/tables.js';

export async function documentRoutes(app: FastifyInstance) {
  await app.register(fileRoutes);
  await app.register(templateRoutes);
  await app.register(libraryRoutes);
  await app.register(esignRoutes);
  // Expired requests, signer reminders and expiring-document reminders, unless background jobs are switched off.
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') {
    app.addHook('onReady', async () => { startDocumentJobs(app.log); });
    app.addHook('onClose', async () => { stopDocumentJobs(); });
  }
}
