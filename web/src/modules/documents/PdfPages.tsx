// The pages of a PDF. What reads and draws a PDF is large, so it loads when a file is shown; every screen takes `PdfPages` from here.
import { later } from '../../lib/ahead';

export interface PageInfo { number: number; width: number; height: number }
export const PdfPages = later(() => import('./PdfPagesView'), 'PdfPages');
