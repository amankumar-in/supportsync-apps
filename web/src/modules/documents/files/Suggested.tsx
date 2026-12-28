// Top of Documents home, as Google Drive's: the few files worth opening now, each with the reason. What was worked on last stands under them.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { act, errorText, type DocumentRow } from '../api';
import { documentsKey } from './data';
import { Details } from './Details';
import { Preview } from './Preview';
import { FileIcon } from './FileIcon';

export function Suggested() {
  const suggested = useQuery({ queryKey: [...documentsKey, 'suggested'], queryFn: () => act<{ documents: Array<DocumentRow & { reason: string }> }>('list_suggested_documents') });
  const [open, setOpen] = useState<number | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const worth = suggested.data?.documents ?? [];
  if (suggested.error) return <p role="alert">{errorText(suggested.error)}</p>;
  if (!worth.length) return null;
  return (
    <>
      <h2 className="dx-part">Suggested</h2>
      <ul className="dx-worth">
        {worth.slice(0, 3).map((d, index) => (
          <li key={d.id}>
            <button type="button" onClick={() => setOpen(index)}><FileIcon doc={d} /><span><b className="l-cut">{d.name}</b><small className="l-cut">{d.reason}</small></span></button>
          </li>
        ))}
      </ul>
      <h2 className="dx-part">Recent</h2>
      {open !== null && <Preview docs={worth} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onDetails={(d) => { setOpen(null); setDetails(d.id); }} />}
      {details && <Details key={details} id={details} folders={[]} onClose={() => setDetails(null)} />}
    </>
  );
}
