// The page of one note (/notes/:id). The note itself is NotePart, which the page of a visit shows too.
import { useParams } from 'react-router';
import { Page } from '../../../ui/Page';
import { NewNote } from './NewNote';
import { NotePart } from './NotePart';

export function NoteEditorPage() {
  const { id } = useParams();
  if (!id || id === 'new') return <NewNote />;
  return <Page><NotePart key={id} id={id} /></Page>;
}
