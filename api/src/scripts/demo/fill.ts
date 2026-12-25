import { setUpAgency } from './setup.js';
import { planMembers, runEvents } from './members.js';

export async function fill() {
  await setUpAgency();
  planMembers();
  await runEvents();
}
