// Material for members about a problem or a medication (CLIN-215). A piece counts only after a named person reviewed it, and it is one language per entry.
// Precedent: patient education in the electronic record, looked up by the code of the problem or drug.
import { defineObject } from '../platform/registry.js';
import { badRequest } from '../lib/errors.js';
import { bool, date, pick, ref, tags, text, url, user } from './helpers.js';

defineObject({
  key: 'education_material', label: 'Education material', plural: 'Education material', items: 'Education materials', group: 'clinical', icon: 'read', hidden: true, noClone: true,
  description: 'Handouts for members, by diagnosis code and medication',
  nameField: 'title',
  fields: [
    text('title', 'Title', { required: true, searchable: true, maxLength: 200 }), pick('language', 'Language', 'language', { required: true }),
    tags('codes', 'Diagnosis codes', { help: 'ICD-10 codes or the start of one, such as E11.' }), tags('medications', 'Medications', { help: 'Medication names as written on the medication list' }),
    ref('document_id', 'File', 'document'), url('link', 'Web page'),
    user('reviewed_by', 'Reviewed by'), date('reviewed_on', 'Review date'), bool('active', 'In use', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Material', columns: 2, fields: ['title', 'language', 'codes', 'medications', 'document_id', 'link', 'reviewed_by', 'reviewed_on', 'active'] }],
  listColumns: ['title', 'language', 'codes', 'medications', 'reviewed_by', 'reviewed_on', 'active'],
  defaultSort: { field: 'title', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const of = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
      if (!of('document_id') && !of('link')) throw badRequest('Add a file or a web page.');
      if (Boolean(of('reviewed_by')) !== Boolean(of('reviewed_on'))) throw badRequest('A review has the reviewer and the date.');
    },
  },
});
