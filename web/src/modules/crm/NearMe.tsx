// Organizations near where the person stands (SCRM-207). The map itself opens in the phone's own map app.
import { App, Button, List, Modal } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatPhone } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';

interface Answer { connected: boolean; places: Array<{ id: string; name: string; address: string; phone: string | null; miles: number }> }

export function NearMe() {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const find = () => {
    if (!('geolocation' in navigator)) { void message.error('This device cannot tell where it is.'); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { act('partners_near', { lat: p.coords.latitude, lon: p.coords.longitude }).then((r) => setAnswer(r as Answer)).catch((e: Error) => void message.error(e.message)).finally(() => setBusy(false)); },
      () => { setBusy(false); void message.error('Allow this page to use your location, and then try again.'); },
      { timeout: 10_000 },
    );
  };
  return (
    <>
      <Button icon={<Icon name="place" />} loading={busy} onClick={find}>Near me</Button>
      <Modal open={answer !== null} title="Organizations near you" footer={null} onCancel={() => setAnswer(null)}>
        {answer && !answer.connected && <Notice of={[{ tone: 'warn', title: 'The address finder is not connected, so distances cannot be worked out.' }]} />}
        {answer?.connected && (
          <List dataSource={answer.places} locale={{ emptyText: 'No organizations with a street address' }} renderItem={(o) => (
            <List.Item actions={[<a key="map" href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(o.address)}`} target="_blank" rel="noreferrer">Map</a>, ...(o.phone ? [<a key="call" href={`tel:${o.phone}`}>Call</a>] : [])]}>
              <List.Item.Meta title={<Link to={`/o/organization/${o.id}`} onClick={() => setAnswer(null)}>{o.name}</Link>} description={`${o.miles} mi · ${o.address}${o.phone ? ` · ${formatPhone(o.phone)}` : ''}`} />
            </List.Item>
          )} />
        )}
      </Modal>
    </>
  );
}
