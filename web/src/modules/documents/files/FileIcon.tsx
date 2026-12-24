// The coloured file-type icon used in lists, the grid and the preview bar.
import { FileExcelOutlined, FileImageOutlined, FileOutlined, FilePdfOutlined, FilePptOutlined, FileTextOutlined, FileWordOutlined, FolderFilled, PlayCircleOutlined, SoundOutlined } from '@ant-design/icons';
import type { DocumentRow } from '../api';

export function FileIcon({ doc, size = 'normal' }: { doc: Pick<DocumentRow, 'mime'>; size?: 'normal' | 'large' }) {
  const mime = doc.mime ?? '';
  const cls = `dx-icon dx-icon-${size}`;
  if (mime === 'application/pdf') return <FilePdfOutlined className={`${cls} dx-icon-pdf`} aria-hidden />;
  if (mime.startsWith('image/')) return <FileImageOutlined className={`${cls} dx-icon-image`} aria-hidden />;
  if (mime.startsWith('audio/')) return <SoundOutlined className={`${cls} dx-icon-media`} aria-hidden />;
  if (mime.startsWith('video/')) return <PlayCircleOutlined className={`${cls} dx-icon-media`} aria-hidden />;
  if (mime.includes('word') || mime === 'application/rtf') return <FileWordOutlined className={`${cls} dx-icon-word`} aria-hidden />;
  if (mime.includes('sheet') || mime.includes('excel') || mime === 'text/csv') return <FileExcelOutlined className={`${cls} dx-icon-sheet`} aria-hidden />;
  if (mime.includes('presentation') || mime.includes('powerpoint')) return <FilePptOutlined className={`${cls} dx-icon-slides`} aria-hidden />;
  if (mime.startsWith('text/')) return <FileTextOutlined className={`${cls} dx-icon-text`} aria-hidden />;
  return <FileOutlined className={cls} aria-hidden />;
}

/** Folder colours an agency can pick, named for people (Drive's palette, by name not hex). */
export const FOLDER_COLORS = [
  { value: 'gray', label: 'Gray' }, { value: 'blue', label: 'Blue' }, { value: 'green', label: 'Green' }, { value: 'gold', label: 'Yellow' },
  { value: 'orange', label: 'Orange' }, { value: 'red', label: 'Red' }, { value: 'purple', label: 'Purple' }, { value: 'cyan', label: 'Teal' },
];

export function FolderIcon({ color, size = 'normal' }: { color?: string | null; size?: 'normal' | 'large' }) {
  const known = FOLDER_COLORS.some((c) => c.value === color) ? color : 'gray';
  return <FolderFilled className={`dx-icon dx-icon-${size} dx-folder-${known}`} aria-hidden />;
}
