// Every file that went to or came from a payer, by any route: what it carried, its fingerprint and what happened.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists edi_transfer (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, payer_id uuid, connection_id uuid, transaction text not null,
     direction text not null, route text not null, file_name text, sha256 text, ok boolean not null default false, message text, reference text, at timestamptz not null default now())`,
  `create index if not exists edi_transfer_agency on edi_transfer (agency_id, at desc)`,
  `create index if not exists edi_transfer_sha on edi_transfer (agency_id, sha256)`,
);
