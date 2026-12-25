// The standard Spanish of the note kinds that come with the product, for the member website. An agency's own translation (Admin > Languages) stands over it.
export const NOTE_KINDS: Record<'en' | 'es', Record<string, string>> = {
  en: {
    outreach: 'Outreach attempt', successful_outreach: 'Successful outreach', assessment: 'Assessment work', care_plan: 'Care plan work', care_coordination: 'Provider coordination', accompaniment: 'Accompaniment',
    transition_of_care: 'Transition support', collateral_contact: 'Collateral contact', member_engagement: 'Member engagement', home_visit: 'Home visit', phone_contact: 'Phone contact', crisis: 'Crisis',
    group_session: 'Group session', dyadic: 'Dyadic service', family_therapy: 'Family therapy', supervision: 'Supervision', case_conference: 'Case conference', administrative: 'Administrative', other: 'Other',
  },
  es: {
    outreach: 'Intento de contacto', successful_outreach: 'Contacto realizado', assessment: 'Trabajo de evaluación', care_plan: 'Trabajo en el plan de atención', care_coordination: 'Coordinación con proveedores', accompaniment: 'Acompañamiento',
    transition_of_care: 'Apoyo en la transición', collateral_contact: 'Contacto con personas de apoyo', member_engagement: 'Participación del miembro', home_visit: 'Visita a domicilio', phone_contact: 'Contacto por teléfono', crisis: 'Crisis',
    group_session: 'Sesión de grupo', dyadic: 'Servicio diádico', family_therapy: 'Terapia familiar', supervision: 'Supervisión', case_conference: 'Reunión sobre el caso', administrative: 'Administrativo', other: 'Otro',
  },
};
