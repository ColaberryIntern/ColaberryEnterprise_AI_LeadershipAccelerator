/**
 * Open House live build: the ten guided-outline questions the audience votes on, each with two sensible
 * answers and two joke answers. The winning answers are composed into the same labelled "idea" block the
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
    key: 'q1', short: "What it's for", question: 'In one sentence, what should this produce, and for whom?',
    label: 'What it should produce, and for whom',
    options: [
      'A daily list of which customer emails are urgent, for a small support team',
      'A weekly summary of every sales lead and who should call them, for a sales manager',
      "A ranked list of which coworker ate my lunch from the office fridge, for HR",
      'A morning report on whether my cat is plotting against me, for me',
    ],
  },
  {
    key: 'q2', short: 'Who uses it', question: 'Who is actually using it, and how comfortable are they with tools like this?',
    label: 'Who uses it',
    options: [
      'Two support reps who live in Gmail and should never have to write a prompt',
      'A sales manager who checks a spreadsheet every Monday morning',
      'My grandma, who still prints her emails',
      'An intern who will only use it if it has emojis',
    ],
  },
  {
    key: 'q3', short: 'What starts it', question: 'What makes it start?',
    label: 'What starts it',
    options: [
      'Something arrives: a new email lands in the inbox (about 200 a week)',
      'A time of day: every weekday at 7 AM',
      'Someone sighs loudly near the coffee machine',
      'A full moon',
    ],
  },
  {
    key: 'q4', short: 'Tools it works with', question: 'Which tools does it need to work with?',
    label: 'Tools it works with',
    options: [
      'Gmail and Google Sheets',
      'Outlook, Slack and HubSpot',
      'A fax machine and a carrier pigeon',
      'Whatever is on the sticky note on my monitor',
    ],
  },
  {
    key: 'q5', short: 'The call it makes', question: "What's the call you're handing over?",
    label: 'The call it makes',
    options: [
      'Deciding which emails are urgent, by who sent them and whether an order number is mentioned',
      'Deciding which leads are hot, by company size and how recently they replied',
      'Deciding who has to bring donuts on Friday',
      'Deciding whether a meeting could have been an email (it always could)',
    ],
  },
  {
    key: 'q6', short: "What you'd check", question: 'What would you want to look at yourself before it goes out?',
    label: 'What I would check before it goes out',
    options: [
      'Any reply that mentions a refund or a cancellation',
      'Anything sent to a customer worth more than $10,000 a year',
      "Any email it writes to my boss after 9 PM",
      'Anything that starts with "Per my last email"',
    ],
  },
  {
    key: 'q7', short: "When it isn't sure", question: "When it isn't sure, what should it do?",
    label: "When it isn't sure",
    options: [
      'Flag it for me',
      'Make its best guess and show its reasoning',
      'Flip a coin and hope for the best',
      'Panic quietly, then ask the intern',
    ],
  },
  {
    key: 'q8', short: 'Running on its own', question: "What would you need to see before you'd let it run on its own?",
    label: 'What I need before it runs on its own',
    options: [
      'Show me everything it prepared before it sends',
      'Send me a summary at the end of the day, in plain words',
      'A pinky promise',
      'A signed note from its mother',
    ],
  },
  {
    key: 'q9', short: "How you'll measure it", question: "How will you know it's working?",
    label: 'How I will measure it',
    options: [
      'The inbox goes from 2 hours every morning to 20 minutes',
      'Every hot lead gets a call the same day',
      'I finally get to eat lunch at lunchtime',
      'My coworkers start calling me a wizard',
    ],
  },
  {
    key: 'q10', short: 'The standout, and the cut', question: 'What would make it stand out, and what can we cut?',
    label: 'The standout, and the cut',
    options: [
      'Standout: it explains every decision in one sentence. Cut: fancy dashboards',
      'Standout: it learns from every correction. Cut: mobile app for now',
      'Standout: it talks like a pirate. Cut: everything else',
      'Standout: confetti on every sent email. Cut: the confetti budget',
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
    'Built live by the audience at the Colaberry Open House. Keep the build playful where the room chose a joke answer, but make it a real, working workflow.',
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
