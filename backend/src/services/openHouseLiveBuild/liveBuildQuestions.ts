/**
 * Open House live build: the ten guided-outline questions the audience votes on, each with two serious
 * business answers and two playful ones that still make a real business. The winning answers are composed into the same labelled "idea" block the
 * portal's guided outline sends (frontend outlineModel.composeIdea), so the build spine sees exactly what a
 * student build would. Pure: no I/O, fully unit tested.
 */

export interface LiveBuildQuestion {
  /** Outline section, matching frontend outlineModel SECTIONS q1..q10. */
  key: string;
  short: string;
  question: string;
  /** The label the composed idea uses for this answer. */
  label: string;
  options: [string, string, string, string];
}

export const LIVE_BUILD_QUESTIONS: LiveBuildQuestion[] = [
  {
    key: "q1", short: "What it's for", question: "In one sentence, what business are we building, and who pays for it?",
    label: "What it should produce, and for whom",
    options: [
      "An AI back office that runs ordering, staffing and payroll for 10,000 independent restaurants, paid monthly by the owners",
      "An AI claims company that settles a car accident claim in 10 minutes instead of 30 days, sold to insurance carriers",
      "A fleet of AI-dispatched drones delivering tacos from every food truck in Texas in under 15 minutes",
      "An AI talent agency that finds, books and pays local influencers for 50,000 small businesses",
    ],
  },
  {
    key: "q2", short: "Who uses it", question: "Who uses it every day, and how comfortable are they with tech?",
    label: "Who uses it",
    options: [
      "Busy owners and managers who live on their phones and will never write a prompt",
      "Operations teams and claims adjusters who live in spreadsheets today",
      "Teenagers running side hustles from their phones",
      "Retirees starting a business who refuse to learn one more app",
    ],
  },
  {
    key: "q3", short: "What starts it", question: "What kicks it off?",
    label: "What starts it",
    options: [
      "A customer event: a new order, claim or request arrives (thousands a day)",
      "The clock: every morning at 6 AM it plans the day for every customer",
      "A customer posts a bad review online",
      "A customer texts the word \"help\"",
    ],
  },
  {
    key: "q4", short: "Tools it works with", question: "Which systems does it plug into?",
    label: "Tools it works with",
    options: [
      "Shopify, Stripe, QuickBooks and Gmail",
      "Salesforce, Slack, Google Sheets and the company database",
      "TikTok, Instagram and a shared Google Calendar",
      "Text messages and WhatsApp, because that is where the customers really are",
    ],
  },
  {
    key: "q5", short: "The call it makes", question: "What's the big decision it makes on its own?",
    label: "The call it makes",
    options: [
      "Which customers are about to leave, and which offer keeps them",
      "Which orders or claims look like fraud, and which get approved in seconds",
      "Which posts will go viral, and the best minute to post them",
      "Which customers deserve a surprise thank you gift this week",
    ],
  },
  {
    key: "q6", short: "What you'd check", question: "What must a human approve before it goes out?",
    label: "What I would check before it goes out",
    options: [
      "Any refund, credit or payout over $500",
      "Anything that promises a customer a price or a delivery date",
      "Every social post before it goes on the company account",
      "Any message to a customer who is already upset",
    ],
  },
  {
    key: "q7", short: "When it isn't sure", question: "When it isn't sure, what should it do?",
    label: "When it isn't sure",
    options: [
      "Hand it to a person, with its reasoning attached",
      "Make its best guess, show how confident it is, and log it for review",
      "Text the owner and wait for a thumbs up",
      "Ask the customer one plain question to clear it up",
    ],
  },
  {
    key: "q8", short: "Running on its own", question: "What would you need to see before you let it run the business on its own?",
    label: "What I need before it runs on its own",
    options: [
      "A daily report of every decision it made, in plain words",
      "Two weeks running side by side with the team, matching their calls",
      "100 real customers handled without a single complaint",
      "A thumbs up from our three most demanding customers",
    ],
  },
  {
    key: "q9", short: "How you'll measure it", question: "How will you know it's working?",
    label: "How I will measure it",
    options: [
      "Every customer saves 20 hours a week and renews every year",
      "Revenue hits $1 million in the first year",
      "A billion dollar valuation by year five",
      "The owner takes a real vacation and the business runs fine",
    ],
  },
  {
    key: "q10", short: "The standout, and the cut", question: "What makes it stand out, and what do we cut?",
    label: "The standout, and the cut",
    options: [
      "Standout: it explains every decision in one sentence. Cut: the mobile app for now",
      "Standout: it gets smarter from every correction. Cut: custom reports",
      "Standout: it texts customers like a friendly human. Cut: the website for now",
      "Standout: customers can just talk to it by voice. Cut: everything outside the first workflow",
    ],
  },
];

export const QUESTION_COUNT = LIVE_BUILD_QUESTIONS.length;

/** Votes per option for one question, always 4 long. */
export type Tally = [number, number, number, number];

/**
 * The winning option index for a tally. Ties go to the lower index, which is always a sensible answer
 * (options 0 and 1), so a silent room still produces a buildable idea. No votes picks option 0.
 */
export function winnerOf(tally: Tally): number {
  let best = 0;
  for (let i = 1; i < 4; i++) if (tally[i] > tally[best]) best = i;
  return best;
}

/**
 * The idea text for the build: one labelled line per question, in the outline's own format.
 * `chosen[i]` is the chosen option index for question i (0..3); out-of-range or missing falls back to 0.
 */
/**
 * The intake fields the spine shows on its own (the Command Center's "Success looks like", the users, the
 * systems), taken from the room's answers to q2 (who uses it), q4 (tools) and q9 (how we'll measure it).
 * Without these the hero reads "No definition recorded in the project intake yet" (seen in the 5 PM rehearsal).
 */
export function liveBuildIntakeFields(chosen: number[]): { users: string; dataSources: string; doneDefinition: string } {
  const pick = (i: number) => {
    const c = Number.isInteger(chosen[i]) && chosen[i] >= 0 && chosen[i] < 4 ? chosen[i] : 0;
    return LIVE_BUILD_QUESTIONS[i].options[c];
  };
  return { users: pick(1), dataSources: pick(3), doneDefinition: pick(8) };
}

export function composeLiveBuildIdea(chosen: number[]): string {
  const lines = LIVE_BUILD_QUESTIONS.map((q, i) => {
    const c = Number.isInteger(chosen[i]) && chosen[i] >= 0 && chosen[i] < 4 ? chosen[i] : 0;
    return `${q.label}: ${q.options[c]}`;
  });
  return [
    'Built live by the audience at the Colaberry Open House: a big, ambitious business idea. Build it as a real product with a working first workflow at its core. Treat every answer as a real business requirement.',
    ...lines,
  ].join('\n');
}

/** Midnight Central at the end of the given Central calendar date (YYYY-MM-DD), as an ISO instant. */
export function offerEndsAt(centralDate: string): string {
  // America/Chicago is UTC-6 in December (CST) and UTC-5 in summer (CDT). 23:59:59 local.
  const probe = new Date(`${centralDate}T12:00:00Z`);
  const offsetLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'shortOffset' })
    .formatToParts(probe).find((p) => p.type === 'timeZoneName')?.value || 'GMT-6';
  const hours = Number((offsetLabel.match(/GMT([+-]\d+)/) || [])[1] || -6);
  const utc = new Date(`${centralDate}T23:59:59Z`).getTime() - hours * 3600 * 1000;
  return new Date(utc).toISOString();
}
