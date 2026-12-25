import { setUpAgency } from './setup.js';
import { planMembers, runEvents } from './members.js';
import { planLife } from './life.js';

export async function fill() {
  await setUpAgency();
  planMembers();
  planLife();
  await runEvents();
}
