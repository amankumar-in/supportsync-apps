// The agreements between the agency and SupportSync, by document reference and date, with the outside services behind the product (COMP-231). SupportSync keeps them
// (console, page of the agency); whoever runs compliance reads them here and shows them to an auditor. Precedent: the trust pages of Box and the vendor list of Vanta.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { loadAgency, platformInfo } from '../platform-console/tenant-info.js';
import { servicesFor } from '../platform-console/processors.js';

defineAction({
  name: 'show_agreements', title: 'Agreements with SupportSync', effect: 'read', duty: true, permission: ['compliance.manage'], input: z.object({}),
  description: 'The business associate agreement with its exhibits, the services agreement and the substance use treatment clause, each by document reference and signed date, and every outside service that may touch the agency’s data.',
  run: async (ctx) => {
    const info = platformInfo(await loadAgency(ctx.agency.id)); const a = info.agreements;
    return {
      practice: info.kind !== 'production',
      agreements: [
        { key: 'baa', name: 'Business associate agreement', reference: info.baaReference, signed_on: a.baaSignedOn, exhibits: a.baaExhibits },
        { key: 'services', name: 'Services agreement', reference: a.servicesReference, signed_on: a.servicesSignedOn, exhibits: null },
        { key: 'part2', name: 'Qualified service organization clause (42 CFR Part 2)', reference: a.part2Reference, signed_on: a.part2SignedOn, exhibits: null },
      ],
      ...(await servicesFor(ctx.agency.id)),
    };
  },
});
