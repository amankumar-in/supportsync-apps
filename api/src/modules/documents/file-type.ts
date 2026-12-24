// What a file really is, read from its contents and never from its name. A picture is taken for what it is (a phone often
// saves HEIC or PNG under the name .jpg); every other file has to be what its name says.
import { badRequest } from '../../lib/errors.js';

type Kind = 'pdf' | 'png' | 'jpg' | 'gif' | 'webp' | 'heic' | 'tif' | 'bmp' | 'rtf' | 'ole' | 'office' | 'mp3' | 'wav' | 'mp4' | 'mail' | 'text';
/** File types people may upload. An agency can take some away (library-settings.ts). */
export const ALLOWED_TYPES: Record<string, { mime: string; label: string; is: Kind }> = {
  pdf: { mime: 'application/pdf', label: 'PDF', is: 'pdf' },
  png: { mime: 'image/png', label: 'Picture', is: 'png' },
  jpg: { mime: 'image/jpeg', label: 'Picture', is: 'jpg' },
  jpeg: { mime: 'image/jpeg', label: 'Picture', is: 'jpg' },
  gif: { mime: 'image/gif', label: 'Picture', is: 'gif' },
  webp: { mime: 'image/webp', label: 'Picture', is: 'webp' },
  heic: { mime: 'image/heic', label: 'Picture', is: 'heic' },
  tif: { mime: 'image/tiff', label: 'Scan', is: 'tif' },
  tiff: { mime: 'image/tiff', label: 'Scan', is: 'tif' },
  bmp: { mime: 'image/bmp', label: 'Picture', is: 'bmp' },
  txt: { mime: 'text/plain', label: 'Text', is: 'text' },
  vtt: { mime: 'text/vtt', label: 'Captions', is: 'text' },
  csv: { mime: 'text/csv', label: 'Spreadsheet (CSV)', is: 'text' },
  rtf: { mime: 'application/rtf', label: 'Document', is: 'rtf' },
  doc: { mime: 'application/msword', label: 'Word document', is: 'ole' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word document', is: 'office' },
  xls: { mime: 'application/vnd.ms-excel', label: 'Excel workbook', is: 'ole' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel workbook', is: 'office' },
  ppt: { mime: 'application/vnd.ms-powerpoint', label: 'Slides', is: 'ole' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'Slides', is: 'office' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', label: 'Document', is: 'office' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', label: 'Spreadsheet', is: 'office' },
  eml: { mime: 'message/rfc822', label: 'Email', is: 'mail' },
  msg: { mime: 'application/vnd.ms-outlook', label: 'Email', is: 'ole' },
  mp3: { mime: 'audio/mpeg', label: 'Audio', is: 'mp3' },
  m4a: { mime: 'audio/mp4', label: 'Audio', is: 'mp4' },
  wav: { mime: 'audio/wav', label: 'Audio', is: 'wav' },
  mp4: { mime: 'video/mp4', label: 'Video', is: 'mp4' },
  mov: { mime: 'video/quicktime', label: 'Video', is: 'mp4' },
};


export const extensionOf = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1] ?? '').toLowerCase();

/** A display name that is safe to show and to put in a download header. It is never used as a path. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 200);
  return cleaned || 'Untitled';
}

const starts = (head: Buffer, ...bytes: number[]) => bytes.every((b, i) => head[i] === b);
const says = (head: Buffer, at: number, text: string) => head.toString('latin1', at, at + text.length) === text;
/** The first entry of a Word, Excel, PowerPoint or OpenDocument file. Any other archive starts with something else. */
const OFFICE = /^(\[Content_Types\]\.xml$|_rels\/|docProps\/|customXml\/|word\/|xl\/|ppt\/|mimetype$|META-INF\/)/;
const HEIC = /^(hei[cxms]|hev[cxms]|mif1|msf1)$/;
const isText = (head: Buffer) => !head.subarray(0, 512).includes(0);
const SIGNS: Array<[Kind, (h: Buffer) => boolean]> = [
  ['pdf', (h) => h.subarray(0, 1024).includes('%PDF-')], ['png', (h) => starts(h, 0x89, 0x50, 0x4e, 0x47)], ['jpg', (h) => starts(h, 0xff, 0xd8, 0xff)], ['gif', (h) => says(h, 0, 'GIF8')],
  ['webp', (h) => says(h, 0, 'RIFF') && says(h, 8, 'WEBP')], ['wav', (h) => says(h, 0, 'RIFF') && says(h, 8, 'WAVE')], ['heic', (h) => says(h, 4, 'ftyp') && HEIC.test(h.toString('latin1', 8, 12))],
  ['mp4', (h) => (says(h, 4, 'ftyp') && !HEIC.test(h.toString('latin1', 8, 12))) || ['moov', 'mdat', 'wide', 'free', 'skip'].some((x) => says(h, 4, x))], ['tif', (h) => starts(h, 0x49, 0x49, 0x2a, 0) || starts(h, 0x4d, 0x4d, 0, 0x2a)], ['bmp', (h) => says(h, 0, 'BM')],
  ['rtf', (h) => says(h, 0, '{\\rtf')], ['ole', (h) => starts(h, 0xd0, 0xcf, 0x11, 0xe0)], ['office', (h) => starts(h, 0x50, 0x4b, 3, 4) && OFFICE.test(h.toString('latin1', 30, 30 + h.readUInt16LE(26)))],
  ['mp3', (h) => says(h, 0, 'ID3') || (h[0] === 0xff && (h[1]! & 0xe6) === 0xe2)], ['mail', (h) => isText(h) && /^(From |[A-Za-z][A-Za-z0-9-]*:)/.test(h.toString('latin1', 0, 200).trimStart())], ['text', isText],
];
const isKind = (kind: Kind, head: Buffer) => SIGNS.find(([k]) => k === kind)![1](head);
/** One ending per kind of picture. */
const PICTURES = ['png', 'jpg', 'gif', 'webp', 'heic', 'tif', 'bmp'] as const;
const TWINS: Record<string, string> = { jpeg: 'jpg', tiff: 'tif' };

/** The endings an agency takes, as a person reads them. */
export const typeList = (refused: string[] = []): string => { const all = [...new Set(Object.keys(ALLOWED_TYPES).filter((t) => !refused.includes(t)).map((t) => (TWINS[t] ?? t).toUpperCase()))]; return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0] ?? 'none'; };

/** Refuses a type that the agency does not take, and a file whose contents are not what its name says. Returns the type to store. */
export function checkFileType(name: string, head: Buffer, refused: string[] = []): { extension: string; mime: string } {
  const extension = extensionOf(name); const type = ALLOWED_TYPES[extension];
  const notTaken = () => badRequest(`“${cleanName(name)}” was not uploaded, because this type of file is not accepted. Accepted types are ${typeList(refused)}.`);
  if (!type || refused.includes(extension)) throw notTaken();
  if (type.mime.startsWith('image/')) {
    const real = PICTURES.find((k) => isKind(k, head)); if (real && refused.includes(real)) throw notTaken();
    if (real) return { extension: ALLOWED_TYPES[extension]!.is === real ? extension : real, mime: ALLOWED_TYPES[real]!.mime };
  } else if (!(starts(head, 0x4d, 0x5a) || starts(head, 0x7f, 0x45, 0x4c, 0x46) || starts(head, 0x23, 0x21)) && isKind(type.is, head)) return { extension, mime: type.mime }; // Programs are refused whatever they are named.
  throw badRequest(`“${cleanName(name)}” is damaged or is not a ${type.label} file. Check the file and try again.`);
}
