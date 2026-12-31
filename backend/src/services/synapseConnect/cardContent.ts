/**
 * What Ali's public card says (SC2.1). Wording follows the approved reference page
 * (docs/synapse-connect/reference/business-card-experience.html), which wins over 06_EXPERIENCE_SPEC.md on wording.
 * Served by GET /api/ali/card so the page holds no copy of its own and a wording change is one edit here.
 *
 * Rules carried from the kit: no emojis, RemixIcon names only, never the word "free", no request for the visitor's
 * contact details on any panel (Exchange, SC2.2a, is the only place a visitor shares anything, and only on tap).
 * Panel actions are either a link (`href`) or an inquiry (`interest`); inquiries are submitted by SC2.2a. The FDE
 * date line and the stories list are filled by SC2.1a from live sources, so they are not here.
 */
import { listIndustries } from './expressLibrary';

export type OfferingKey = 'business' | 'fde' | 'speak' | 'train' | 'built' | 'partner';
export type Interest = 'ai_for_business' | 'fde' | 'speaking' | 'training' | 'partnership' | 'staying_connected';

export interface PanelAction { label: string; primary: boolean; href?: string; interest?: Interest }
export interface CardContent {
  identity: { name: string; initials: string; role: string; statement: string; linkedin_url: string; portrait_url: string | null };
  status: string;
  tiles_heading: string;
  tiles: Array<{ key: OfferingKey; icon: string; label: string; hint: string }>;
  panels: {
    fde: { title: string; sub: string; path: string[]; actions: PanelAction[] };
    speak: { title: string; sub: string; formats: string[]; talks: Array<{ title: string; audience: string }>; actions: PanelAction[] };
    train: { title: string; sub: string; programs: string[]; actions: PanelAction[] };
    built: { title: string; sub: string; actions: PanelAction[] };
    partner: { title: string; sub: string; kinds: string[]; actions: PanelAction[] };
    exchange: { title: string; sub: string };
  };
  /** samples: the "Or try one:" row, one per library industry (SC4.1); tapping one fills the box with its sentence. */
  question: { title: string; sub: string; placeholder: string; samples_label: string; samples: CardSample[]; button: string };
  powered_by: string;
}

export interface CardSample { label: string; text: string }

/** The examples row comes from the industry library, so a new industry adds its own example with no copy here. */
export const CARD_SAMPLES: CardSample[] = listIndustries().map((i) => ({ label: i.name, text: i.sampleAnswer }));

export const CARD_CONTENT: CardContent = {
  identity: {
    name: 'Ali Muwwakkil',
    initials: 'AM',
    role: 'Managing Director and Forward Deployed Engineer',
    statement: 'I build AI systems. I teach people how to build them. I speak about how they are changing the way we work.',
    linkedin_url: 'https://www.linkedin.com/in/ali-muwwakkil-6278992b/',
    // The same headshot as the instructor page (frontend/public/ali-muwwakkil.png), cropped square at 400 px:
    // sharp enough for the card's 72 px circle at 3x and the flyer's 0.4 in photo at 300 dpi (SP0 default 4).
    portrait_url: '/ali-card-portrait.jpg',
  },
  status: 'AI systems online',
  tiles_heading: 'How can I help you?',
  tiles: [
    { key: 'business', icon: 'ri-building-line', label: 'AI for your business', hint: 'See your AI opportunities' },
    { key: 'fde', icon: 'ri-graduation-cap-line', label: 'Become an FDE', hint: 'Come to an Open House' },
    { key: 'speak', icon: 'ri-mic-2-line', label: 'Book me to speak', hint: 'Keynotes, panels, workshops' },
    { key: 'train', icon: 'ri-team-line', label: 'Train your team', hint: 'Corporate AI training' },
    { key: 'built', icon: 'ri-stack-line', label: "See what we've built", hint: 'Solutions and case studies' },
    { key: 'partner', icon: 'ri-shake-hands-line', label: 'Partner with me', hint: 'Explore working together' },
  ],
  panels: {
    fde: {
      title: 'Become a Forward Deployed Engineer',
      sub: "Don't just use AI. Learn to build the systems businesses need.",
      path: ['Open House', 'Live AI build', 'FDE training', 'Portfolio projects', 'Internship experience, where eligible', 'Career preparation'],
      actions: [
        { label: 'Reserve my seat', primary: true, href: '/open-house?utm_source=business_card&utm_medium=in_person' },
        { label: 'Explore FDE training', primary: false, href: 'https://training.colaberry.com/' },
        { label: 'Join the Monday build', primary: false, href: '/monday-build?utm_source=business_card&utm_medium=in_person' },
      ],
    },
    speak: {
      title: 'Book Ali to speak',
      sub: 'Bring the future of work to your audience. Ali builds with AI live on stage, so people see it instead of hearing about it.',
      formats: ['Keynotes', 'Panels', 'Workshops'],
      talks: [
        { title: 'Split the Work: what humans should keep and AI should handle', audience: 'Executives' },
        { title: 'Get Your Mondays Back', audience: 'Professionals' },
        { title: 'Your Next Employee Could Be an AI Agent', audience: 'Business owners' },
        { title: 'The Rise of the Forward Deployed Engineer', audience: 'Tech and careers' },
        { title: 'From AI Experimentation to Measurable ROI', audience: 'Leadership teams' },
        { title: 'Trust Before Intelligence', audience: 'Enterprise leaders' },
      ],
      actions: [{ label: 'Invite Ali to speak', primary: true, interest: 'speaking' }],
    },
    train: {
      title: 'Train your team',
      sub: 'Teach your employees to find AI opportunities in their own work, then build them.',
      programs: [
        'Executive AI strategy', 'Department-specific AI workshops', 'Human and AI task design',
        'AI agent development', 'Forward Deployed Engineer development', 'Responsible AI implementation',
      ],
      actions: [{ label: 'Design training for my team', primary: true, interest: 'training' }],
    },
    built: {
      title: "See what we've built",
      sub: 'Real solutions, shown as before and after. Filter to businesses like yours.',
      actions: [{ label: 'Browse all stories', primary: false, href: '/proof' }],
    },
    partner: {
      title: 'Partner with me',
      sub: "Pick what fits. I'll come back with how we could work together.",
      kinds: [
        'Technology partnerships', 'Government contracting', 'Workforce development',
        'Educational partnerships', 'Joint ventures', 'Referrals and implementation',
      ],
      actions: [{ label: 'Start the conversation', primary: true, interest: 'partnership' }],
    },
    exchange: {
      title: "Let's stay connected",
      sub: "Save my details or find me on LinkedIn. You get my contact either way.",
    },
  },
  question: {
    title: 'What could AI do for your business?',
    sub: "Tell me what you do. I'll show you what's possible.",
    placeholder: "We're a 35-person construction company and estimates take too long...",
    samples_label: 'Or try one:',
    samples: CARD_SAMPLES,
    button: 'Show my opportunities',
  },
  powered_by: 'Powered by Synapse',
};
