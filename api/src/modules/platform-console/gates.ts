// Every compliance gate of one agency in one list: whether it is open, on what evidence, and what would open it (CONS-223).
// Nothing is decided here and no gate has a switch of its own: each line reads the same facts that the door itself asks.
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { approvalProblem, listProcessors, SERVICES, type Service } from './processors.js';
import { isFictionalOnly, platformInfo, vendorMissing } from './tenant-info.js';

export interface Gate { key: string; name: string; open: boolean; evidence: string | null; needs: string | null }

export async function gatesOf(agency: { settings: Record<string, unknown> }): Promise<Gate[]> {
  const info = platformInfo(agency); const real = !isFictionalOnly(agency); const today = dayIn(DEFAULT_ZONE);
  const records = 'A production agency with a signed business associate agreement recorded';
  const gate = (key: string, name: string, open: boolean, evidence: string | null, needs: string): Gate => ({ key, name, open, evidence: open ? evidence : null, needs: open ? null : needs });
  const out: Gate[] = [
    gate('records', 'Real member records', real, `Agreement ${info.baaReference}`, records),
    gate('sending', 'Claims, plan files and registry reports', real && Boolean(info.goAhead), info.goAhead ? `Go-ahead ${info.goAhead.reference}, recorded by ${info.goAhead.by}` : null, real ? 'The owner’s written go-ahead' : records),
  ];
  for (const [channel, name] of [['sms', 'Texts to people'], ['email', 'Emails to people']] as const) {
    const missing = vendorMissing(agency.settings, channel); const a = info.agreements;
    const on = channel === 'sms' ? `Vendor agreement ${a.textVendorSignedOn}, number registered ${a.textRegisteredOn}, rules reviewed ${a.textReviewedOn}` : `Vendor agreement ${a.emailVendorSignedOn}`;
    out.push(gate(channel, name, real && !missing, on, real ? missing! : records));
  }
  const processors = await listProcessors();
  for (const [service, name] of Object.entries(SERVICES) as Array<[Service, string]>) {
    const ok = processors.find((p) => p.service === service && p.approved_at && !approvalProblem(p, today));
    out.push(gate(service, name, real && Boolean(ok), ok ? `${ok.name}, agreement ${ok.baa_reference}` : null, real ? 'A service approved in the register, with a signed agreement' : records));
  }
  return out;
}
