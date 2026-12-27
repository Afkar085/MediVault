const TOP_PAGES = ['home', 'journey', 'summary', 'profile'];
// Screens reached from Home keep Home lit, so the bar always says where you are.
const SECTION = { search: 'home', doctors: 'home', 'doctor-detail': 'journey', 'visit-detail': 'journey', review: 'home', records: 'home', labs: 'home', family: 'profile' };

/** The main section a page belongs to. */
export const sectionOf = (page) => (TOP_PAGES.includes(page) ? page : SECTION[page] || 'home');
