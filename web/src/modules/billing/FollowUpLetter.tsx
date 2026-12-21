// A plain text appeal or dispute letter built from the claim, the remittance line and the payer's reason.
// A person edits, prints and signs it; the product never signs or sends anything.
import { CopyOutlined, DownloadOutlined, PrinterOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Button, Input, Modal, Select, Tabs, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LETTER_KINDS, letterTemplate, MERGE_FIELDS, mergeLetter, serviceDates, type LetterFacts, type LetterKind } from './followUpData';
import { codeText, copyText, label, money, saveText } from './shared';
import type { ClaimDetail, WorkItem } from './types';

function printText(title: string, text: string) {
  const win = window.open('', '_blank', 'width=820,height=900');
  if (!win) return false;
  const pre = win.document.createElement('pre');
  pre.textContent = text;
  win.document.title = title;
  win.document.body.appendChild(pre);
  win.focus();
  win.print();
  return true;
}

export function useLetterFacts(item: WorkItem, detail: ClaimDetail | undefined): LetterFacts {
  const { meta } = useMeta();
  return useMemo(() => {
    const claim = detail?.claim;
    const line = detail?.remittanceLines.find((l) => l.id === item.remittance_line_id);
    const charge = detail?.lines.find((l) => l.id === item.service_line_id);
    const address = meta.agency.address ?? {};
    const provider = detail?.document.billingProvider;
    const street = [provider?.street ?? address.street, provider?.unit].filter(Boolean).join(' ');
    const cityLine = [provider?.city ?? address.city, [provider?.state ?? address.state, provider?.zip ?? address.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return {
      agencyName: provider?.name ?? meta.agency.legal_name ?? meta.agency.name, agencyAddress: [street, cityLine].filter(Boolean).join('\n'), agencyPhone: formatPhone(provider?.phone ?? meta.agency.phone ?? ''), agencyNpi: provider?.npi ?? meta.agency.npi ?? '',
      senderName: meta.user.name, senderTitle: meta.membership.title ?? '', payerName: detail?.document.payer.name ?? label(item, 'payer_id', ''), memberName: label(item, 'member_id', ''), memberId: detail?.document.subscriber.memberId ?? '',
      claimNumber: claim?.number ?? label(item, 'claim_id', ''), payerClaimNumber: claim?.payer_claim_number ?? line?.payer_claim_number ?? '', serviceDates: serviceDates(claim, line),
      codes: charge ? codeText(charge) : line ? codeText(line) : (detail?.lines ?? []).map((l) => codeText(l)).filter((v, i, all) => all.indexOf(v) === i).join(', '),
      billed: line?.billed != null ? money(line.billed) : charge?.charge != null ? money(charge.charge) : claim ? money(claim.total_charge) : '', paid: line?.paid != null ? money(line.paid) : claim ? money(claim.total_paid) : '',
      amount: item.amount != null ? money(item.amount) : '', reasonCodes: item.payer_reason_codes ?? '', reasonText: item.payer_reason_text ?? '', remittanceDate: formatDate(claim?.paid_on ?? item.received_on), today: formatDate(agencyToday()),
    };
  }, [item, detail, meta]);
}

export function LetterModal({ item, detail, open, onClose, onSent }: { item: WorkItem; detail: ClaimDetail | undefined; open: boolean; onClose: () => void; onSent: (kind: LetterKind) => void }) {
  const { message } = App.useApp();
  const facts = useLetterFacts(item, detail);
  const [kind, setKind] = useState<LetterKind>(item.type === 'underpayment' ? 'dispute' : item.type === 'rejection' ? 'reconsideration' : 'appeal');
  const [template, setTemplate] = useState<string | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const currentTemplate = template ?? letterTemplate(kind);
  const text = edited ?? mergeLetter(currentTemplate, facts);
  const missing = MERGE_FIELDS.filter((f) => !facts[f.key] && currentTemplate.includes(`{{${f.key}}}`));
  const name = `${item.number}-${kind}-letter.txt`;
  return (
    <Modal
      open={open} onCancel={onClose} width={860} title={`Letter for ${item.number}`} destroyOnHidden
      footer={[
        <Button key="copy" icon={<CopyOutlined />} onClick={async () => ((await copyText(text)) ? message.success('Letter copied') : message.error('Could not copy. Select the text and copy it by hand.'))}>Copy</Button>,
        <Button key="download" icon={<DownloadOutlined />} onClick={() => saveText(name, text)}>Download</Button>,
        <Button key="print" icon={<PrinterOutlined />} onClick={() => { if (!printText(name, text)) message.error('Your browser blocked the print window. Allow pop-ups for this site, or download the letter.'); }}>Print</Button>,
        <Button key="sent" type="primary" icon={<SendOutlined />} onClick={() => onSent(kind)}>Record that it was sent</Button>,
      ]}
    >
      <div className="bl-stack-tight">
        <Alert type="info" showIcon title="A person signs and sends this letter" description="SupportSync fills in the facts on file. It does not sign the letter, send it or decide what to argue. Read it, add your reasons and enclosures, then print it or paste it into the payer’s form." />
        <div className="bl-row">
          <label htmlFor="bl-fu-letter-kind">Kind of letter</label>
          <Select id="bl-fu-letter-kind" className="bl-fu-letter-kind" value={kind} onChange={(value) => { setKind(value); setTemplate(null); setEdited(null); }} options={LETTER_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
          <Typography.Text type="secondary">{LETTER_KINDS.find((k) => k.value === kind)?.about}</Typography.Text>
        </div>
        {missing.length > 0 && <Alert type="warning" showIcon title="Some facts are not on file" description={`Fill these in by hand: ${missing.map((f) => f.label).join(', ')}.`} />}
        <Tabs
          items={[
            {
              key: 'letter', label: 'Letter',
              children: (
                <div className="bl-stack-tight">
                  <Input.TextArea aria-label="Letter text" className="bl-fu-letter-text" value={text} onChange={(e) => setEdited(e.target.value)} autoSize={{ minRows: 16, maxRows: 28 }} />
                  {edited !== null && <Button size="small" type="link" className="bl-fu-link-left" onClick={() => setEdited(null)}>Throw away my edits and fill in the template again</Button>}
                </div>
              ),
            },
            {
              key: 'template', label: 'Template and merge fields',
              children: (
                <div className="bl-stack-tight">
                  <Typography.Text type="secondary">Words in double braces are replaced with the facts on file. Changing the template rebuilds the letter.</Typography.Text>
                  <Input.TextArea aria-label="Letter template" className="bl-fu-letter-text" value={currentTemplate} onChange={(e) => { setTemplate(e.target.value); setEdited(null); }} autoSize={{ minRows: 12, maxRows: 22 }} />
                  <dl className="bl-kv bl-fu-merge">
                    {MERGE_FIELDS.map((f) => (
                      <div key={f.key} className="bl-fu-merge-row">
                        <dt><Tag className="bl-code">{`{{${f.key}}}`}</Tag> {f.label}</dt>
                        <dd>{facts[f.key] || <Typography.Text type="warning">Not on file</Typography.Text>}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ),
            },
          ]}
        />
      </div>
    </Modal>
  );
}
