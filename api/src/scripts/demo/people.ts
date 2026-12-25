// Sixty fictional members: who they are and how far each one has come.
export type Stage = 'new' | 'review' | 'waiting' | 'declined' | 'outreach' | 'unreached' | 'accepted' | 'assessment' | 'plan_review' | 'active' | 'closed';
export interface Spec { n: number; first: string; last: string; dob: string; sex: 'F' | 'M'; language: string; city: string; zip: string; street: string; housing: string; population: string; stage: Stage; reason: string }

const NAMES = `Alma Rivera F|Marcus Bell M|Carmen Delgado F|Minh Pham M|Denise Carter F|Rafael Quintero M|Fatima Haddad F|James Whitaker M|Rosa Jimenez F|Terrence Boyd M
Linh Vo F|Gerald Simmons M|Yesenia Cruz F|Howard Lutz M|Priscilla Nava F|Deshawn Harris M|Olga Petrova F|Luis Camacho M|Brenda Kowalski F|Samir Aziz M
Teresa Fuentes F|Walter Greene M|Nadia Romero F|Kenji Sato M|Latoya Freeman F|Arturo Villanueva M|Margaret Doyle F|Isaiah Turner M|Guadalupe Soto F|Peter Novak M
Angela Monroe F|Hector Ibanez M|Shirley Watkins F|Omari Jackson M|Veronica Salas F|Dennis Harper M|Mei Lin F|Ruben Aguilar M|Patricia Nolan F|Andre Dupree M
Maribel Orozco F|Clarence Hobbs M|Sunita Rao F|Javier Montes M|Donna Ellison F|Tobias Krause M|Beatriz Luna F|Raymond Choi M|Cynthia Vargas F|Elijah Stone M
Lorena Pacheco F|Franklin Reese M|Naomi Feldman F|Eduardo Barrios M|Joyce Tillman F|Vincent Marino M|Araceli Mendoza F|Calvin Brooks M|Irina Sokolova F|Mateo Herrera M`.split(/[|\n]/);

const STAGES: Array<[Stage, number]> = [['active', 26], ['plan_review', 3], ['assessment', 5], ['accepted', 4], ['outreach', 7], ['unreached', 2], ['new', 4], ['review', 3], ['waiting', 2], ['declined', 2], ['closed', 2]];
const PLACES: Array<[string, string]> = [['Santa Maria', '93454'], ['Santa Maria', '93458'], ['Lompoc', '93436'], ['Orcutt', '93455'], ['Guadalupe', '93434'], ['Santa Barbara', '93101'], ['Goleta', '93117'], ['San Luis Obispo', '93401']];
const STREETS = ['Broadway', 'Cypress Avenue', 'Miller Street', 'Ocean Avenue', 'Foster Road', 'Pine Street', 'College Drive', 'Alvin Avenue', 'Donovan Road', 'Western Avenue'];
const LANGUAGES = ['english', 'english', 'spanish', 'english', 'spanish', 'english', 'english', 'vietnamese', 'english', 'spanish'];
const HOUSING = ['housed', 'housed', 'unsheltered', 'shelter', 'staying_with_others', 'at_risk_of_losing_housing'];
const POPULATIONS = ['homeless_adult', 'avoidable_utilization', 'smi_sud_adult', 'ltc_risk', 'avoidable_utilization', 'smi_sud_adult'];
const REASONS = ['Three emergency visits in two months and no regular doctor.', 'Lost housing in the autumn and missing medical follow-ups.', 'Discharged from hospital with new diabetes medicines and no help at home.',
  'Asked for help with depression, food and keeping appointments.', 'Older adult living alone with falls and memory concerns.', 'Frequent hospital stays for heart failure and trouble getting to the clinic.'];

/** Spread so that every stage has people from every part of the list. */
export function people(): Spec[] {
  const order: Stage[] = []; const left = STAGES.map(([s, n]) => ({ s, n }));
  while (order.length < 60) for (const l of left) if (l.n > 0) { order.push(l.s); l.n--; }
  return NAMES.map((full, i) => {
    const [first, last, sex] = full.split(' ') as [string, string, 'F' | 'M'];
    const [city, zip] = PLACES[i % PLACES.length]!;
    return { n: i, first, last, sex, dob: `${1946 + ((i * 17) % 58)}-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-${String(1 + ((i * 11) % 27)).padStart(2, '0')}`, language: LANGUAGES[i % LANGUAGES.length]!, city, zip,
      street: `${120 + i * 37} ${STREETS[i % STREETS.length]}`, housing: HOUSING[i % HOUSING.length]!, population: POPULATIONS[i % POPULATIONS.length]!, stage: order[i]!, reason: REASONS[i % REASONS.length]! };
  });
}
