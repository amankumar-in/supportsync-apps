// The counties as answers of a list, under the keys the server uses. The names come from the one list of the web app.
import { CA_COUNTIES } from '../../onboarding/counties';

export const COUNTY_OPTIONS = CA_COUNTIES.map((c) => ({ value: c.value.toLowerCase().replaceAll(' ', '_'), label: c.label }));
