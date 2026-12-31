/**
 * The sample preview Ali approved (scratchpad cardreport/sample_report2.py, "Love it", 2026-12-30). Every number,
 * name, company and event here is invented for illustration; the page labels each panel "Sample" while this view
 * is shown. Tones come from the same RULES as live data, so the sample proves the formatting rules too.
 */
import { toneOf, type Tone } from './cardPerformanceFormat';
import type { CardView, EventLine, SourceLine } from './cardPerformanceViewTypes';

const up = (text: string) => ({ dir: 'up' as const, text });
const down = (text: string) => ({ dir: 'down' as const, text });

const roiCell = (rev: number, cost: number) => {
  if (!cost) return { text: 'no cost', tone: 'n' as Tone };
  const r = (rev - cost) / cost;
  return { text: `${r.toFixed(1)}x`, tone: toneOf('roi', r) };
};
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

// source, visits, leads, customers, revenue, cost; "Events" rows have no lead rate (scanned people skip the card).
const SOURCES: Array<[string, number, number, number, number, number]> = [
  ['Printed card', 96, 14, 4, 16000, 350],
  ['Email signature', 61, 7, 2, 7000, 0],
  ['LinkedIn', 42, 5, 1, 3500, 0],
  ['Events (Boston, Dallas)', 15, 15, 3, 12000, 1800],
];

function sourceLine([name, visits, leads, customers, rev, cost]: (typeof SOURCES)[number]): SourceLine {
  const isEvent = name.startsWith('Events');
  const lr = Math.round((100 * leads) / visits);
  const lc = Math.round((100 * customers) / leads);
  return {
    id: null, name, visits, leads,
    leadRate: isEvent ? { text: 'n/a', tone: 'n' } : { text: `${lr}%`, tone: toneOf('lead_rate', lr) },
    toCustomer: { text: `${lc}%`, tone: toneOf('lead_to_customer', lc) },
    revenue: usd(rev), roi: roiCell(rev, cost), costCents: cost * 100, pack: '', partner: '',
  };
}

// SP2.3 sample rows (invented): industry, sources, visits, demos, contacts, leads, customers, revenue.
const PACKS: Array<[string, number, number, number, number, number, number, number]> = [
  ['Sample industry A', 3, 24, 11, 6, 5, 1, 4000],
  ['Sample industry B', 1, 9, 4, 2, 1, 0, 0],
];
// partner, pack, visits, demos, contacts, leads, customers, commission owed (dollars).
const PARTNERS: Array<[string, string, number, number, number, number, number, number]> = [
  ['Sample Partner One', 'Sample industry A', 14, 7, 4, 3, 1, 120],
  ['Sample Partner Two', 'Sample industry A', 6, 2, 1, 1, 0, 0],
];

// name, kind, when, city, visits, leads, customers, revenue, cost
const EVENTS: Array<[string, EventLine['kind'], string, string, number, number, number, number, number]> = [
  ['Boston Tech Leaders Breakfast', 'Event', 'Dec 9', 'Boston', 9, 10, 2, 8000, 1200],
  ['Plano office park run', 'Run', 'Dec 18', 'Plano', 12, 8, 2, 6000, 0],
  ['Dallas AI Summit', 'Event', 'Dec 11', 'Dallas', 6, 5, 1, 4000, 600],
  ['Frisco coworking run', 'Run', 'Dec 22', 'Frisco', 7, 3, 0, 0, 0],
  ['Richardson chamber mixer run', 'Run', 'Dec 27', 'Richardson', 5, 2, 0, 0, 50],
];

function eventLine([name, kind, when, city, visits, leads, customers, rev, cost]: (typeof EVENTS)[number]): EventLine {
  const lc = leads ? Math.round((100 * customers) / leads) : 0;
  return {
    name, kind, when: `${when} · ${city}`, visits, leads, customers,
    toCustomer: { text: `${lc}%`, tone: toneOf('lead_to_customer', lc) },
    revenue: usd(rev), cost: usd(cost), roi: roiCell(rev, cost),
  };
}

const TOTAL: SourceLine = {
  id: null, name: 'Total', visits: 214, leads: 41,
  leadRate: { text: '19%', tone: toneOf('lead_rate', 19) },
  toCustomer: { text: '24%', tone: toneOf('lead_to_customer', 24) },
  revenue: '$38,500', roi: roiCell(38500, 2150), costCents: 215000, pack: '', partner: '',
};

export const SAMPLE_VIEW: CardView = {
  mode: 'sample',
  takeaway: 'Sample: $16.90 back for every $1 spent. Visits are up 38% and lead rate held at 19%. The Richardson run is the one to rethink.',
  kpis: [
    { key: 'visits', label: 'Visits', value: '214', tone: 'n', change: up('38% vs prior 30 days'), subs: ['163 unique people', '51 repeat visits', '42 from LinkedIn'] },
    { key: 'engaged', label: 'Engaged', value: '61%', tone: 'a', change: down('3 pts vs prior'), subs: ['131 people', '58 told the AI their business', '47 saved or swapped'] },
    { key: 'leads', label: 'Leads', value: '41', tone: toneOf('lead_rate', 19), change: up('24% vs prior'), subs: ['29 from the card, 12 scanned', '19% of visits', '15 booked a call'] },
    { key: 'customers', label: 'Customers', value: '10', tone: toneOf('lead_to_customer', 24), change: up('+2 vs prior'), subs: ['24% of leads', '$3,850 average', '21 days lead to customer'] },
    { key: 'revenue', label: 'Revenue', value: '$38,500', tone: 'n', change: up('31% vs prior'), subs: ['$940 per lead', '$180 per visit', 'Printed card: $16,000'] },
    { key: 'roi', label: 'ROI', value: '16.9x', tone: toneOf('roi', 16.9), change: up('up from 11.2x'), subs: ['$38,500 revenue / $2,150 cost', 'Best: printed card 44.7x', 'Lowest: Richardson run'] },
  ],
  daily: {
    labels: ['17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30'],
    bars: [6, 9, 11, 4, 3, 18, 22, 12, 5, 14, 9, 26, 31, 44],
    line: [17, 11, 18, 25, 0, 22, 14, 8, 20, 14, 22, 15, 19, 18],
    lineMax: 40,
  },
  dailyNote: 'Read together: the Dec 28 to 30 jump in visits came from the LinkedIn posts, and the lead rate held, so the new traffic converts as well as card scans.',
  funnel: [
    { label: 'Opened the card', value: 214 }, { label: 'Did something on it', value: 131 },
    { label: 'Told the AI about their business', value: 58 }, { label: 'Shared their details', value: 29 },
    { label: 'Leads (incl. 12 you scanned)', value: 41 }, { label: 'Booked a call', value: 15 }, { label: 'Became a customer', value: 10 },
  ],
  sources: SOURCES.map(sourceLine),
  total: TOTAL,
  packs: PACKS.map(([industry, sources, visits, demos, contacts, leads, customers, rev]) => ({
    key: industry, industry, sources, visits, demos, contacts, leads, customers, revenue: rev ? usd(rev) : 'No revenue data yet',
  })),
  partners: PARTNERS.map(([name, pack, visits, demos, contacts, leads, customers, owed]) => ({
    key: name, name, pack, visits, demos, contacts, leads, customers, commission: `${usd(owed)}.00`,
  })),
  commissionNote: 'Sample: commission owed is every unpaid commission recorded for a partner, all time. Nothing is paid automatically.',
  events: EVENTS.map(eventLine),
  eventChart: { labels: EVENTS.map((e) => e[0].split(' ')[0]), bars: EVENTS.map((e) => e[5]), line: EVENTS.map((e) => Math.round((100 * e[6]) / e[5])), lineMax: 40 },
  industries: [
    ['Construction', 14], ['Healthcare', 11], ['Professional services', 9], ['Logistics', 7], ['Insurance', 6], ['Restaurants', 5],
    ['Manufacturing', 5], ['Real estate', 4], ['Dental', 3], ['Education', 3], ['Retail', 2], ['Legal', 2],
  ].map(([label, n]) => ({ label: String(label), count: Number(n) })),
  ideas: [
    { label: 'Change order capture', muted: 'Construction', value: 12 }, { label: 'Patient scheduling', muted: 'Healthcare', value: 10 },
    { label: 'Proposal drafting', muted: 'Professional services', value: 9 }, { label: 'Renewal outreach', muted: 'Insurance', value: 6 },
    { label: 'Dispatch updates', muted: 'Logistics', value: 5 },
  ],
  people: [
    { key: 'p1', who: 'Dana Ruiz', detail: 'VP Operations, Northfield Logistics', from: 'Dallas AI Summit', industry: 'Logistics', status: 'Customer' },
    { key: 'p2', who: 'Priya Nair', detail: 'Director of IT, Brightwater Health', from: 'LinkedIn', industry: 'Healthcare', status: 'Customer' },
    { key: 'p3', who: 'Marcus Lee', detail: 'CFO, Harbor Point Dental Group', from: 'Email signature', industry: 'Dental', status: 'Booked a call' },
  ],
  actions: [
    { label: 'Answered "What could AI do for your business?"', value: 58 }, { label: 'Opened an AI idea for their business', value: 51 },
    { label: "Saved Ali's contact", value: 33 }, { label: 'Watched the AI agent run', value: 29 }, { label: 'Opened "Train your team"', value: 22 },
  ],
  visits: [
    { key: 'v1', when: 'Dec 30, 8:14 AM', from: 'LinkedIn', actions: 'Answered the AI question (logistics); opened 2 AI ideas; saved your contact' },
    { key: 'v2', when: 'Dec 30, 7:52 AM', from: 'Printed card', actions: 'Watched the AI agent run; took the build plan; shared their details' },
    { key: 'v3', when: 'Dec 29, 11:05 AM', from: 'Printed card', actions: 'Photographed their card; booked a call' },
  ],
};
