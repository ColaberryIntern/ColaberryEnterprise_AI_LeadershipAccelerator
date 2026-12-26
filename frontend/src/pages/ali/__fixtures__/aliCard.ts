/** The /ali card payload in the shape backend/src/services/synapseConnect/cardContent.ts serves, shared by the AliCardPage suites. */
const action = (label: string, extra: Record<string, unknown>) => ({ label, primary: true, ...extra });
export const CARD = {
  identity: { name: 'Ali Muwwakkil', initials: 'AM', role: 'Managing Director and Forward Deployed Engineer', statement: 'I build AI systems.', linkedin_url: 'https://www.linkedin.com/in/ali-muwwakkil-6278992b/', portrait_url: null },
  status: 'AI systems online',
  tiles_heading: 'How can I help you?',
  tiles: [
    { key: 'business', icon: 'ri-building-line', label: 'AI for your business', hint: 'h' },
    { key: 'fde', icon: 'ri-graduation-cap-line', label: 'Become an FDE', hint: 'h' },
    { key: 'speak', icon: 'ri-mic-2-line', label: 'Book me to speak', hint: 'h' },
    { key: 'train', icon: 'ri-team-line', label: 'Train your team', hint: 'h' },
    { key: 'built', icon: 'ri-stack-line', label: "See what we've built", hint: 'h' },
    { key: 'partner', icon: 'ri-shake-hands-line', label: 'Partner with me', hint: 'h' },
  ],
  panels: {
    fde: { title: 'Become a Forward Deployed Engineer', sub: 's', path: ['Open House', 'Live AI build'], actions: [action('Reserve my seat', { href: '/open-house?utm_source=business_card' }), { label: 'Explore FDE training', primary: false, href: 'https://training.colaberry.com/' }] },
    speak: { title: 'Book Ali to speak', sub: 's', formats: ['Keynotes', 'Panels', 'Workshops'], talks: [{ title: 'Get Your Mondays Back', audience: 'Professionals' }], actions: [action('Invite Ali to speak', { interest: 'speaking' })] },
    train: { title: 'Train your team', sub: 's', programs: ['Executive AI strategy'], actions: [action('Design training for my team', { interest: 'training' })] },
    built: { title: "See what we've built", sub: 's', actions: [{ label: 'Browse all stories', primary: false, href: '/proof' }] },
    partner: { title: 'Partner with me', sub: 's', kinds: ['Joint ventures', 'Government contracting'], actions: [action('Start the conversation', { interest: 'partnership' })] },
    exchange: { title: "Let's stay connected", sub: 's' },
  },
  question: { title: 'What could AI do for your business?', sub: 's', placeholder: 'p', samples_label: 'Or try one:', samples: [{ label: 'Logistics', text: 'We run 50 trucks.' }], button: 'Show my opportunities' },
  powered_by: 'Powered by Synapse',
};
