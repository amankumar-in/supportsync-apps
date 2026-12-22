// The one table foster care owns besides its record types: when each agency's daily check last ran.
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists foster_run (agency_id uuid primary key references agency(id) on delete cascade, ran_on date not null)`);
