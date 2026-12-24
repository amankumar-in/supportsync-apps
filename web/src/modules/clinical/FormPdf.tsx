// A PDF from Documents inside a form, drawn by our own page viewer: a phone's browser shows no PDF inside a page. Loaded only when a form has one.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { API_URL } from '../../config';
import { fetchBytes } from '../documents/api';
import { PdfPages } from '../documents/PdfPages';
// The viewer's own styles: the link and member website pages load no documents screen that would bring them.
import '../../styles/documents.css';

export default function FormPdf({ href, label, page }: { href: string; label: string; /** “Page {n}” in the language of the form. */ page: string }) {
  const file = useQuery({ queryKey: ['form-pdf', href], retry: false, staleTime: Infinity, queryFn: async () => (await fetchBytes(href.slice(API_URL.length))).data });
  // The link beside it still opens the file when it cannot be drawn here.
  if (file.error) return null;
  return file.data ? <div role="group" aria-label={label}><PdfPages data={file.data} pageLabel={(n, of) => `${page.replace('{n}', String(n))} / ${of}`} /></div> : <Skeleton active />;
}
