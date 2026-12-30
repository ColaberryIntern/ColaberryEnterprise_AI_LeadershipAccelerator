/**
 * The card performance page renders ONE CardView at a time, built either from the live report (toCardView) or from
 * the approved sample (SAMPLE_VIEW). Because a whole view is one or the other, no panel can mix sample and real data.
 */
import type { ChangeView, Tone } from './cardPerformanceFormat';

export type ViewMode = 'real' | 'sample';

export interface KpiTile { key: string; label: string; value: string; tone: Tone; change: ChangeView; subs: string[] }
export interface BarRow { label: string; muted?: string; value: number }
export interface Cell { text: string; tone: Tone }

export interface SourceLine {
  /** The source id, for the inline cost control; null for sample rows and totals. */
  id: string | null;
  name: string;
  visits: number;
  leads: number;
  leadRate: Cell;
  toCustomer: Cell;
  revenue: string;
  roi: Cell;
  costCents: number | null;
}

export interface EventLine {
  name: string;
  when: string;
  kind: 'Event' | 'Run' | 'Meeting';
  visits: number;
  leads: number;
  customers: number;
  toCustomer: Cell;
  revenue: string;
  cost: string;
  roi: Cell;
}

export interface ChartData { labels: string[]; bars: number[]; line: Array<number | null>; lineMax: number }
export interface PersonLine { key: string; who: string; detail: string; from: string; industry: string; status: string }
export interface VisitLine { key: string; when: string; from: string; actions: string }
export interface CloudWord { label: string; count: number }

export interface CardView {
  mode: ViewMode;
  takeaway: string;
  kpis: KpiTile[];
  daily: ChartData;
  dailyNote: string;
  funnel: BarRow[];
  sources: SourceLine[];
  total: SourceLine | null;
  events: EventLine[];
  eventChart: ChartData;
  industries: CloudWord[];
  ideas: BarRow[];
  people: PersonLine[];
  actions: BarRow[];
  visits: VisitLine[];
}
