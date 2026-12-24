// A file chosen in a field of a record is attached to that record, so that it stands in its documents and is as closed as the record.
import { getObject } from '../../platform/registry.js';
import { onRecordEvent, resolveObject } from '../../platform/engine.js';
import { ifMissing, logFailure } from '../../lib/errors.js';
import { linkDocument } from './files.js';

onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type === 'deleted' || object === 'document' || !getObject(object)) return;
  const fields = (await resolveObject(ctx.agency.id, object)).fields.filter((f) => f.display === 'file' && (type === 'created' || (changes && f.key in changes)));
  for (const f of fields) { const id = record[f.key]; if (typeof id === 'string' && ctx.can('document.edit')) await linkDocument(ctx, id, object, String(record.id)).catch(ifMissing(undefined)).catch(logFailure('File of a field')); }
});
