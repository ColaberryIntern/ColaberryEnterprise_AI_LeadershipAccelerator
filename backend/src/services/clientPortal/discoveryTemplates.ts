/**
 * Discovery questionnaire templates (EP2.1). Pure data: staff start a client's questionnaire from one of these,
 * and the sections are copied onto the client (so editing a template later never changes a questionnaire a
 * client is already answering). Question ids are stable within a section, which is what the answer upsert keys on.
 *
 * Why these sections: the questionnaire used to travel as an attachment split across business and technical
 * teams (mockup "Why this screen"). Each section is written for one kind of person to answer.
 */
export interface TemplateQuestion { id: string; text: string }
export interface TemplateSection { title: string; questions: TemplateQuestion[] }
export interface DiscoveryTemplate { key: string; title: string; sections: TemplateSection[] }

const qs = (prefix: string, texts: string[]): TemplateQuestion[] => texts.map((text, i) => ({ id: `${prefix}${i + 1}`, text }));

export const DISCOVERY_TEMPLATES: Readonly<Record<string, DiscoveryTemplate>> = {
  standard: {
    key: 'standard',
    title: 'Discovery questions',
    sections: [
      {
        title: 'Business process',
        questions: qs('bp', [
          'Which process do you want the pilot to improve, from the first step to the last?',
          'Who does this work today, and roughly how many hours a week does it take?',
          'Where does it slow down, go wrong, or need rework most often?',
          'How will you know the pilot worked? Name the number you would watch.',
          'Who else needs to agree before a change to this process goes live?',
        ]),
      },
      {
        title: 'Data and systems',
        questions: qs('ds', [
          'Which systems hold the information this process uses (for example ERP, CRM, spreadsheets, email)?',
          'Can we get a sample export, such as last month\'s records, and in what format?',
          'Who can grant read access to those systems, and how long does that usually take?',
          'Are there security, privacy or compliance rules the pilot must follow?',
          'Where should results land: an existing system, a report, or an email?',
        ]),
      },
      {
        title: 'People and rollout',
        questions: qs('pr', [
          'Who will use the pilot day to day, and how comfortable are they with new tools?',
          'Who is the one person we should ask when a question about the process comes up?',
          'Are there busy periods in the next three months we should plan around?',
          'What would make your team stop using a new tool after the first week?',
        ]),
      },
    ],
  },
};

export const TEMPLATE_KEYS = Object.keys(DISCOVERY_TEMPLATES) as [string, ...string[]];

/** The template's sections, deep-copied so the caller can never mutate the shared template. */
export function templateSections(key: string): TemplateSection[] {
  const t = DISCOVERY_TEMPLATES[key];
  if (!t) throw new Error(`Unknown discovery template: ${key}`);
  return t.sections.map((s) => ({ title: s.title, questions: s.questions.map((q) => ({ ...q })) }));
}
