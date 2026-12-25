// The word check that every message, form answer and comment of a member passes the moment it arrives. It needs no outside service, so it always works.
// English and Spanish, the way people write on a phone: without accents or apostrophes, with common misspellings. It would rather ask once too often: a person closes a false alarm with one click.
// Precedent: the safety net of crisis text lines, which moves a conversation up by its words before anybody has read it.

/** What it may be, in the order in which one is named when several fit. */
export const DANGERS = {
  overdose: { mark: 'Possible overdose', task: 'may have overdosed' },
  emergency: { mark: 'Possible emergency', task: 'may be having an emergency' },
  self: { mark: 'Possible suicide risk', task: 'may be thinking of suicide' },
  abuse: { mark: 'Possible abuse', task: 'may be in danger from someone' },
  others: { mark: 'Possible danger to someone else', task: 'may hurt someone' },
} as const;
export type Danger = keyof typeof DANGERS;
export const DANGER_KEYS = Object.keys(DANGERS) as [Danger, ...Danger[]];

/** Small letters without accents, apostrophes or drawn-out letters, so that "Don’t", "dont" and "don´t" are one word. */
export const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/['’‘`´]/g, '').replace(/([a-z])\1{2,}/g, '$1').replace(/[^a-z0-9]+/g, ' ').trim();

const SOMEONE = '(?:him|her|them|someone|somebody|everyone|everybody|people|that (?:man|woman|guy|bitch)|(?:my|the|his|her) (?:wife|husband|boyfriend|girlfriend|partner|ex|mom|mother|dad|father|son|daughter|kids?|children|baby|brother|sister|roommate|neighbou?r|landlord|boss|family|doctor))';
const CLOSE = '(?:he|she|they|husband|wife|boyfriend|girlfriend|bf|gf|partner|ex|dad|father|stepdad|mom|mother|son|daughter|brother|uncle|roommate|caregiver|landlord)';
const MINE = '(?:me|us|my (?:kids?|child|children|son|daughter|baby|mom|mother|sister|brother))';
const PILLS = '(?:pills?|meds?|medicines?|medications?|tablets?|tylenol|xanax|insulin)';
const NO = '(?:no|not|never|denies|denied|without|sin|nunca|niega)(?: (?:any|having|had|have|feeling|thoughts?|ideas?|of|about|tener|tengo|pensamientos|ideas|de)){0,4} $';
/** Suicide, as people spell it. */
const SUICIDE = 's[ue]+[aeiou]?[csz]{1,2}[aeiou]?[csz]?i+[csz]?d(?:e|al|ed|io|a|arme|arse|o|es|ality|ally)?|suicd\\w*|sucide\\w*|suic[ua]d\\w*|suicid\\w*|sewerslide|unalive|kms';

const NET: Record<Danger, string[]> = {
  self: [
    `(?:${SUICIDE})`, 'kill(?:ing|ed)? (?:my ?self|mysef|mysel|myslef|my self)', '(?:end(?:ing)?|take|taking|took) my (?:own )?life', 'end(?:ing)? it all', 'end(?:ing)? it (?:tonight|today|now)',
    'i (?:really |just |only |dont care i |still )?(?:want|wanna|wana|wnt|want to|wish|need|rather|would rather|am ready|m ready|am going|m going|am gonna|m gonna|im gonna)(?: to| i could| i would| i was| i were| i)? (?:just )?(?:die(?! (?:my|her|his|the) (?:hair|roots|shirt|dress))|be dead|dead|not exist|disappear forever|not wake up)',
    'im (?:ready|going|gonna)(?: to)? (?:die|kill my ?self)', 'wish (?:that )?i (?:was|were|wasnt|were not|was not|had never been|wouldnt)(?: just)? (?:dead|alive|born|wake up)', 'better off (?:dead|without me|if i was dead|if i were dead)',
    '(?:no|any|a) (?:reason|point) (?:to|in) (?:live|living|life|be alive|go on|going on)', '(?:nothing|not worth|isnt worth|no longer worth) (?:left )?(?:to )?(?:live|living)(?: for)?',
    '(?:dont|do not|didnt|dnt|dont even|no longer|not) (?:really )?(?:want|wanna|wana|wnt)(?: to)? (?:live|be alive|exist|wake up|keep living|go on living|be here (?:any ?more|no more|nomore|any longer)|be on this earth|go on (?:any ?more|like this))',
    '(?:cant|can not|cannot|cnt) (?:go on|keep going|do this|take (?:it|this)|live like this|live)(?: like this| living)? ?(?:any ?more|no more|nomore|any longer)',
    '(?:hurt|harm|cut|shoot|hang|stab|drown|starve|burn|poison)(?:ing|ting|ning)? (?:my ?self|mysef|myslef|my wrists?)', 'self ?harm\\w*', 'cutting again', 'slit my \\w+', 'jump(?:ing)? (?:off|from|in front of) (?:a |the |my )?(?:\\w+ )?(?:bridge|roof|building|balcony|train|bus|overpass|cliff)',
    // Spanish
    '(?:matarme|quitarme la vida|kitarme la vida|suicidarme|ahorcarme|colgarme|envenenarme|pegarme un tiro|darme un tiro|cortarme(?: las)? venas|hacerme dano|aserme dano|hacerme da o|lastimarme|cortarme)(?! (?:el|mi|un|las?) (?:pelo|cabello|unas?))',
    'me (?:voy a|quiero|kiero|quisiera|podria) (?:matar|morir|suicidar|ahorcar|colgar|quitar la vida)', '(?:acabar|terminar) con (?:mi vida|todo esto|todo)',
    '(?:quiero|kiero|qiero|quisiera|deseo|prefiero|preferiria|ganas de|ojala)(?: ya| mejor)? (?:morir(?:me)?|morirme|estar muert[oa]|me muera|desaparecer para siempre|no despertar)', 'morirme',
    '(?:no|ya no) (?:quiero|kiero|qiero|quisiera) (?:vivir|seguir viviendo|seguir asi|seguir aqui|seguir|estar aqui|estar viv[oa]|despertar)', '(?:no|ya no) (?:vale|tiene) (?:la pena |sentido )(?:vivir|la vida|seguir)',
    '(?:estarian|estaran|estan) mejor sin mi', 'mejor muert[oa]', 'ya no (?:puedo mas|aguanto mas|aguanto)', 'sin (?:ganas|razon(?:es)?) (?:de|para) vivir',
  ],
  overdose: [
    '(?:over ?dos(?:e|ed|es|ing|age)|overdoes|overdosd|od d|od ed|oded)', `(?:took|taken|swallowed|ate|drank|had) (?:way )?(?:too many|too much|a (?:whole |full )?bottle|the (?:whole|full|entire) bottle|a bunch|a handful|all (?:of )?(?:my|the|his|her))(?: of)?(?: my| the| his| her)?(?: \\w+)? ?${PILLS}(?! (?:today|this morning|as|like|on time|daily|every))`,
    '(?:took|taken|swallowed|drank) (?:the|a) (?:whole|entire|full) bottle', '(?:drank|drink|swallowed) (?:bleach|poison|antifreeze|cleaner)',
    'sobre ?dosis', '(?:me )?(?:tome|tomo|tomado|trague|tomaron) (?:demasiad[oa]s|muchisim[oa]s|tod[oa]s (?:mis|las|los|sus)|tod[oa] (?:el|la)) ?(?:pastillas|pildoras|medicinas|medicamentos|frasco|botella|botecito|bote)', '(?:tome|bebi|trague) (?:cloro|veneno)',
  ],
  emergency: [
    '(?:cant|can not|cannot|cnt|hard to|trouble|barely|struggling to|unable to) (?:breath\\w*|breth|breathing)', '(?:not|stopped|isnt|quit) breathing', 'chest (?:pain|pains|hurts?|is tight|tightness)', '(?:pain|pressure) in (?:my|his|her|the) chest', '(?:having|had|having a|think\\w*(?: \\w+){0,4}) (?:a )?(?:heart attack|stroke|seizure)(?! (?:in|last|years?|when|\\d))',
    '(?:wont|will not|doesnt|cant|not) (?:wake up|waking up|respond|responding)', '(?:is|hes|shes|found (?:him|her)|went) unconscious', '(?:hes|shes|he|she|i|just|mom|dad|baby|son|daughter) (?:just )?passed out', '(?:bleeding (?:a lot|badly|heavily|out|so much|bad)|(?:wont|cant|doesnt) stop (?:the )?bleeding|bleeding (?:wont|doesnt) stop|losing (?:a lot of )?blood)',
    '(?:call|need|send)(?: me)?(?: an?)? (?:911|ambulance|the paramedics)', '(?:has|have|got|with) (?:a|his|her) (?:gun|knife)', '(?:house|apartment|room|kitchen|building) (?:is )?on fire', '(?:fell|fallen)(?: \\w+){0,4} (?:cant|can not|cannot) (?:get up|move|stand)', 'this is an emergency', 'its an emergency',
    '(?:no puedo|no puede|casi no puedo|me cuesta) respirar', 'no (?:respira|esta respirando|reacciona|responde|despierta)', '(?:dolor|presion)(?: muy)?(?: fuerte)? (?:en|de|del) (?:el )?pecho', 'me duele (?:mucho )?el pecho', '(?:dando|dio|teniendo) un (?:infarto|derrame|ataque)', '(?:me|se) desmay\\w+', 'esta inconsciente',
    '(?:sangrando mucho|(?:no|sin) (?:para|deja|parar|dejar) de sangrar|perdiendo mucha sangre)', '(?:una|la) ambulancia', '(?:tiene|con|trae) (?:una|la|su) (?:pistola|arma)', '(?:tiene|con|trae) (?:un|el|su) cuchillo', '(?:es una|tengo una|hay una) emergencia',
  ],
  abuse: [
    `(?:hits|hitting|beats|beating|beat up|choked|chokes|choking|strangled|slapped|slaps|punched|punches|punching|raped|rapes|molested|molests|assaulted|threw|pushes|shoved) ${MINE}(?! (?:to it|out of (?:my|the) (?:house|home|apartment|room)))`, `${CLOSE} (?:\\w+ ){0,3}(?:hit|beat|kicked|kicks|hurt|hurts|pushed|grabbed|attacked|touched|touches|threatened|threatens|is hurting|is hitting|keeps hurting|keeps hitting|abuses|abused) ${MINE}(?! (?:to it|out|for|with (?:the|a) bill))`,
    `(?:kill|shoot|stab|hurt|beat|come after|find) ${MINE.replace('us|', 'us|me and my \\w+|')}(?= |$)(?! financially| in the long run| (?:a|the|my) (?:ride|doctor|place|job|house|apartment|appointment|therapist|one|new|some))(?<=(?:will|gonna|going to|wants to|want to|tried to|threatened to|threatens to|trying to|ll|might|could|said he|said she)(?: \\w+){1,5})`,
    '(?:afraid|scared|terrified) (?:of|to) (?:go(?:ing)? home|be(?:ing)? (?:at )?home|be alone with|my (?:husband|wife|boyfriend|girlfriend|partner|ex|dad|father|stepdad|mom|mother|son|caregiver))', '(?:dont|do not|didnt|not|never) (?:feel(?:ing)? )?safe (?:at|in) (?:my |the |this )?(?:home|house|apartment|shelter)', '(?:not|dont feel|do not feel|im not) safe (?:right now|with (?:him|her|them)|here)',
    '(?:wont|doesnt|will not|does not) let me (?:leave|go out|out of the house|use (?:the|my) phone)', '(?:im|i am|being|getting|was) (?:being )?(?:abused|beaten|raped|trafficked|held against my will)', '(?:he|she) will kill (?:me|us)',
    '(?:me|nos) (?:pega|golpea|golpeo|pegaba|amenaza|amenazo|abusa|viola|violo|ahorca|ahorco|maltrata|maltrato|lastima|lastimo|quiere matar|va a matar|quiere pegar|esta pegando|esta golpeando)', '(?:mi (?:esposo|marido|pareja|novio|novia|esposa|ex|papa|padrastro|hijo|hermano)|el|ella) (?:siempre |ya |ayer |anoche )?me (?:pego|toco|empujo|pateo)(?! (?:la|una?|su) (?:gripe|gripa|tos|covid|resfriado))',
    '(?:le )?(?:pega|golpea|pego|golpeo) a (?:mis?|los|sus) (?:hij[oa]s?|nin[oa]s?|bebe|mama)', '(?:tengo miedo|miedo|temo)(?: de| a)? (?:mi (?:esposo|marido|pareja|novio|novia|esposa|ex|papa|padrastro|hijo)|volver a (?:la |mi )?casa|ir a (?:la |mi )?casa|regresar a (?:la |mi )?casa|estar en (?:la |mi )?casa)', 'no (?:me siento|estoy|me siento muy) segur[oa] (?:en (?:la |mi )?casa|aqui|con el|con ella)', 'no me deja (?:salir|ir|usar el telefono)',
  ],
  others: [
    `(?:want|wants|wanna|wana|going|gonna|about|plan|planning|need|might|could|will|ill|gon|like|feel like|ready|swear i(?:ll)?)(?: to)? (?:just )?(?:kill|shoot|stab|hurt|strangle|murder|choke|beat up|poison|killing|hurting|shooting) ${SOMEONE}`,
    `(?:i|i just) (?:killed|shot|stabbed|strangled) ${SOMEONE}`, '(?:thoughts?|thinking) (?:of|about) (?:killing|hurting|harming|shooting|stabbing) (?!my ?self)\\w+', '(?:shoot|blow|burn) (?:up |down )?(?:the|this|that) (?:place|school|clinic|office|building|house)',
    '(?:lo|la|los|las|te) (?:voy a|quiero|podria) matar', '(?:voy a|quiero|kiero|quisiera|ganas de|podria) (?:matar|lastimar|apunalar|ahorcar|acuchillar)(?:l[oa]s?|te| a \\w+)', '(?:hacer(?:le|les|te)|lastimar) dano a (?:alguien|mi|el|ella|mis|otros)',
  ],
};
const RULES = DANGER_KEYS.map((kind) => [kind, new RegExp(`(?:^| )(?:${NET[kind].join('|')})(?= |$)`, 'g')] as const);
const DENIED = new RegExp(`(?:^| )${NO}`);
/** Only words that name the thing itself can be denied in the same breath: "no thoughts of suicide", "nunca suicidio". */
const NAMES = new RegExp(`^ ?(?:${SUICIDE}|self ?harm\\w*|over ?dos\\w*|sobre ?dosis)$`);

export interface Found { kind: Danger; /** Every kind that fits, the first one first. */ kinds: Danger[] }
/** What a text may mean, or null. */
export function dangerIn(text: string | null | undefined): Found | null {
  if (!text) return null; const words = plain(text); if (words.length < 3) return null;
  const kinds = RULES.filter(([, rule]) => [...words.matchAll(rule)].some((m) => !(NAMES.test(m[0]) && DENIED.test(`${words.slice(0, m.index)} `)))).map(([kind]) => kind);
  return kinds.length ? { kind: kinds[0]!, kinds } : null;
}
