// Queries and actions shared by every place that browses files: the Documents workspace and the
// Documents tab on a member, episode, referral or claim.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber } from '../../../lib/format';
import { api, ApiError } from '../../../lib/api';
import { getOverview, type ChecklistItem, type DocumentRow, type ListResult } from '../api';

/** Where a browser is looking. A record scope shows only that record's files. */
export interface Scope {
  view: 'folder' | 'all' | 'recent' | 'starred' | 'mine' | 'shared' | 'expiring' | 'trash';
  folderId?: string | null;
  record?: { object: string; id: string; label?: string };
}

export interface Filters { q?: string; category?: string; type?: string; tag?: string; signature?: string; sensitive?: boolean; owner?: string; member?: string; kind?: string; /** A folder and everything under it. */ within?: string; from?: string; to?: string }
export interface Sort { key: string; dir: 'asc' | 'desc' }

export const documentsKey = ['documents'] as const;
/** "1 document", "3 documents". */
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
export const isSearch = (f: Filters) => Object.values(f).some(Boolean);

export function listPath(scope: Scope, filters: Filters, sort: Sort, page: number, pageSize: number): string {
  const params = new URLSearchParams();
  const searching = isSearch(filters);
  if (scope.record) {
    if (scope.record.object === 'member') params.set('member', scope.record.id);
    else { params.set('object', scope.record.object); params.set('record', scope.record.id); }
  } else {
    // A search covers every folder, the way Drive's search box does, unless the person is in the trash.
    params.set('view', searching && scope.view === 'folder' ? 'all' : scope.view);
    if (scope.view === 'folder' && !searching && scope.folderId) params.set('folder', scope.folderId);
  }
  if (filters.q) params.set('q', filters.q);
  if (filters.category) params.set('category', filters.category);
  if (filters.type) params.set('type', filters.type);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.tag) params.set('tag', filters.tag);
  if (filters.signature) params.set('signature', filters.signature);
  if (filters.sensitive) params.set('sensitive', '1');
  for (const key of ['owner', 'within', 'from', 'to'] as const) if (filters[key]) params.set(key, filters[key]!);
  if (filters.member && !scope.record) params.set('member', filters.member);
  params.set('sort', sort.key);
  params.set('dir', sort.dir);
  params.set('page', String(page));
  params.set('pageSize', String(pageSize));
  return `/api/documents?${params.toString()}`;
}

export function useDocumentList(scope: Scope, filters: Filters, sort: Sort, page: number, pageSize: number) {
  return useQuery({
    queryKey: [...documentsKey, 'list', scope.view, scope.folderId ?? null, scope.record?.object ?? null, scope.record?.id ?? null, filters, sort, page, pageSize],
    queryFn: () => api<ListResult>(listPath(scope, filters, sort, page, pageSize)),
    placeholderData: (previous) => previous,
  });
}

export function useOverview() {
  return useQuery({ queryKey: [...documentsKey, 'overview'], queryFn: getOverview, staleTime: 30_000 });
}

export function useChecklist(record: Scope['record']) {
  return useQuery({
    queryKey: [...documentsKey, 'checklist', record?.object ?? null, record?.id ?? null],
    queryFn: () => api<{ checklist: ChecklistItem[] }>(`/api/documents/record/${record!.object}/${record!.id}`).then((r) => r.checklist),
    enabled: Boolean(record && record.object === 'member'),
  });
}

export function useRefreshDocuments() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: documentsKey });
}

/** True when the server asks for a reason before opening a sensitive file. */
export const needsReason = (error: unknown) => error instanceof ApiError && error.status === 428;

export const isFolderRow = (row: BrowserRow): row is FolderItem => row.rowType === 'folder';
export interface FolderItem { rowType: 'folder'; id: string; name: string; color: string | null; count: number; parent_id: string | null; restricted: boolean; shared: boolean; /** Files can be added, but not seen. */ blind: boolean }
export type FileItem = DocumentRow & { rowType: 'file' };
export type BrowserRow = FolderItem | FileItem;

/** A short label for the kind of file, as Drive shows it in its Type column. */
export function fileTypeLabel(doc: Pick<DocumentRow, 'mime' | 'extension'>): string {
  const mime = doc.mime ?? '';
  if (mime === 'application/pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'Image';
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.startsWith('video/')) return 'Video';
  if (mime.includes('word') || mime === 'application/rtf') return 'Word document';
  if (mime.includes('sheet') || mime.includes('excel') || mime === 'text/csv') return 'Spreadsheet';
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'Presentation';
  if (mime.startsWith('text/')) return 'Text';
  return (doc.extension ?? 'File').toUpperCase();
}
