/** Fake job posts for the MK1.3 parser tests. Invented text and numbers: no real client, job or price. */
export const NOW = new Date('2026-12-06T12:00:00Z');

export const FIXED_URL = 'https://www.upwork.com/jobs/Build-an-AI-intake-agent_~01abc234def567/';
export const FIXED_TEXT = `Build an AI intake agent for a clinic front desk
Posted 2 hours ago
Fixed-price
$5,000
We need an agent that answers patient intake questions and books visits.
Skills: Python, LLM, RAG, Twilio
Proposals: 10 to 15
Payment method verified
$12K+ total spent
80% hire rate
24 jobs posted
4.9 of 5 reviews`;

export const HOURLY_TEXT = `Senior engineer to harden an LLM evaluation pipeline
Posted 3 days ago
Hourly: $40-$60/hr
Expected duration: 1 to 3 months
Skills: Python | Evaluation | MLOps
Proposals: Less than 5
Payment unverified`;

export const LABELLED_BUDGET_TEXT = `Dashboard for warehouse KPIs
Budget: 2,500
Posted yesterday`;

export const JSON_EXPORT = {
  id: '~09fedcba7654321',
  url: 'https://www.upwork.com/jobs/~09fedcba7654321',
  title: 'Chatbot for a property manager',
  description: 'Answer tenant questions from our policy PDFs.',
  budget: { type: 'fixed', min: 3000, max: 3000 },
  skills: ['LLM', 'Retrieval'],
  proposals_count: 7,
  posted_at: '2026-12-05T09:30:00Z',
  client: { payment_verified: true, country: 'US', total_spent: '8000', hire_rate: 60, jobs_posted: 11, rating: 4.7 },
};
