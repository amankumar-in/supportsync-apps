// Text with fields of a record in it. The formatted editor is large, so it loads when somebody writes in one; every screen takes `MergeEditor` from here.
import { later } from '../../../lib/ahead';

export const MergeEditor = later(() => import('./MergeEditorView'), 'MergeEditor');
