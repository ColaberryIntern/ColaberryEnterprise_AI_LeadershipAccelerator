/**
 * Hosted services a learner cannot use without an account, and the escape hatch that makes
 * naming one acceptable.
 *
 * WHY THIS EXISTS
 *
 * The credential rule in `buildPromptFactory` catches a prompt that SAYS it needs a
 * credential: it looks for the words "api key", "oauth", "service account" and their
 * neighbours. Ten prompts were test-built by hand, and two of the six failures slipped past
 * that rule entirely, because neither prompt used a credential word at all. The GPU
 * Management CLI and the AI Ad Manager simply named a hosted service and left the account
 * implied. A learner follows the plan, reaches the first call, and discovers they need to
 * go and sign up for something.
 *
 * So this module checks the other half of the same idea: not "does the prompt admit it needs
 * a credential" but "does the prompt depend on something that has no anonymous access".
 *
 * THE ESCAPE HATCH IS THE POINT, NOT AN AFTERTHOUGHT
 *
 * Plenty of good build ideas only make sense against a hosted service. The factory
 * instruction already tells the model what to do about that: ship a small recorded fixture
 * of the service's responses so the acceptance test runs for anyone on day one, and let the
 * learner swap in their own account later. A prompt that does that is fine, and this check
 * must not punish it. So a hosted-service name is only a problem when the prompt offers no
 * fixture and no local substitute.
 *
 * DELIBERATE OMISSIONS, EACH ONE A FALSE POSITIVE AVOIDED
 *
 * - Plain `git`, `GitPython` and a local clone are NOT flagged. Only the GitHub API is. The
 *   Code Review Agent Evaluator passed its test-build by scoring a local repository, and a
 *   rule that rejected it would be rejecting a prompt that demonstrably works.
 * - Hugging Face is absent on purpose. Downloading a public model needs no account, so
 *   flagging it would reject the exact local-first path this rule wants to encourage.
 * - Plain `MongoDB` and `Postgres` are absent; only `MongoDB Atlas` is listed, because the
 *   local servers need nobody's permission.
 */

/** The prompt ships its own data, so the hosted service is not a gate on running it. */
export const FIXTURE_RE = /\b(fixtures?|recorded (?:response|sample|fixture)s?|pre-?recorded|canned (?:response|data)|sample (?:json|csv|data|file|dataset|response)s?|mock(?:ed)? (?:response|api|server|data|client)s?|stub(?:bed)? (?:response|api|client)s?|offline copy|saved responses?|local (?:file|folder|directory|repo|repository|dataset|copy|csv|json)s?|seed data)\b/i;

/** A local stand-in for the hosted thing, which is the other acceptable answer. */
export const LOCAL_ALTERNATIVE_RE = /\b(ollama|llama\.cpp|lm studio|localstack|minio|locally[- ]hosted (?:model|llm)|local (?:model|llm))\b/i;

/**
 * Each entry is a service whose API has no anonymous access. The pattern is deliberately
 * narrow where the bare word is ambiguous: "github api" rather than "github", because a
 * local git repository is fine and a GitHub API call is not.
 */
export const HOSTED_SERVICES: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: 'Google Ads', re: /\bgoogle ads\b/i },
  { name: 'Google Analytics', re: /\bgoogle analytics\b/i },
  { name: 'Google Search Console', re: /\bsearch console\b/i },
  { name: 'Google Tag Manager', re: /\btag manager\b/i },
  { name: 'the YouTube Data API', re: /\byoutube data api\b/i },
  { name: 'a Google API', re: /\bgoogle (?:cloud|drive|sheets|calendar|maps|gmail)\b/i },
  { name: 'the Meta graph API', re: /\b(?:facebook|instagram|meta)\s+(?:graph\s+)?api\b/i },
  { name: 'Meta Ads', re: /\bmeta ads\b/i },
  { name: 'the X API', re: /\b(?:twitter|x)\s+api\b/i },
  { name: 'the LinkedIn API', re: /\blinkedin api\b/i },
  { name: 'the Reddit API', re: /\breddit api\b/i },
  { name: 'the GitHub API', re: /\b(?:github\s+(?:api|rest|graphql)|octokit)\b/i },
  { name: 'Slack', re: /\bslack\b/i },
  { name: 'Discord', re: /\bdiscord\b/i },
  { name: 'Notion', re: /\bnotion\b/i },
  { name: 'Airtable', re: /\bairtable\b/i },
  { name: 'HubSpot', re: /\bhubspot\b/i },
  { name: 'Salesforce', re: /\bsalesforce\b/i },
  { name: 'Shopify', re: /\bshopify\b/i },
  { name: 'Stripe', re: /\bstripe\b/i },
  { name: 'Twilio', re: /\btwilio\b/i },
  { name: 'SendGrid', re: /\bsendgrid\b/i },
  { name: 'Mailchimp', re: /\bmailchimp\b/i },
  { name: 'Zoom', re: /\bzoom api\b/i },
  { name: 'Jira', re: /\bjira\b/i },
  { name: 'Trello', re: /\btrello\b/i },
  { name: 'Asana', re: /\basana\b/i },
  { name: 'Figma', re: /\bfigma\b/i },
  { name: 'AWS', re: /\b(?:aws|amazon s3|s3 bucket)\b/i },
  { name: 'Google Cloud', re: /\bgoogle cloud\b/i },
  { name: 'Azure', re: /\bazure\b/i },
  { name: 'Heroku', re: /\bheroku\b/i },
  { name: 'Vercel', re: /\bvercel\b/i },
  { name: 'Netlify', re: /\bnetlify\b/i },
  { name: 'Cloudflare', re: /\bcloudflare\b/i },
  { name: 'MongoDB Atlas', re: /\bmongodb atlas\b/i },
  { name: 'Firebase', re: /\bfirebase\b/i },
  { name: 'Supabase', re: /\bsupabase\b/i },
  { name: 'Pinecone', re: /\bpinecone\b/i },
  { name: 'Algolia', re: /\balgolia\b/i },
  { name: 'OpenAI', re: /\b(?:openai|gpt-?[45](?:\.\d)?(?:[- ]turbo)?)\b/i },
  { name: 'the Anthropic API', re: /\b(?:anthropic|claude)\s+api\b/i },
  { name: 'the Gemini API', re: /\bgemini api\b/i },
];

/**
 * The other half of the problem, and the one a name list can never catch.
 *
 * The GPU Management CLI failed its hand build without naming a single service. It said
 * "available GPUs from different cloud providers" and "various cloud providers' APIs", and
 * left it there. A learner reaches step 2 and has nothing to call, because the prompt never
 * decided what it was calling. That is worse than naming a service they lack an account
 * for: there is not even a sign-up page to go to.
 *
 * So an unnamed remote dependency is its own problem, and it is reported differently,
 * because the fix is different: name the thing, or ship the fixture.
 */
export const GENERIC_REMOTE_RE = /\b(?:(?:various|different|multiple|several|other)\s+(?:cloud\s+)?providers?'?s?|cloud\s+providers?'?s?\s+apis?|third[-\s]party\s+apis?|external\s+apis?|the\s+provider'?s?\s+api)\b/i;

export type HostedServiceHit = { service: string; matched: string };

/**
 * The first hosted service the text depends on, or null.
 *
 * Returns null as soon as the text offers a fixture or a local substitute, because then the
 * learner can run it on day one and the service is an upgrade rather than a gate. That
 * ordering is the whole rule: this is not a ban on naming a SaaS, it is a requirement that
 * naming one comes with a way to run without it.
 */
export function findHostedServiceDependency(text: string): HostedServiceHit | null {
  const s = String(text || '');
  if (!s.trim()) return null;
  if (FIXTURE_RE.test(s) || LOCAL_ALTERNATIVE_RE.test(s)) return null;
  for (const { name, re } of HOSTED_SERVICES) {
    const m = re.exec(s);
    if (m) return { service: name, matched: m[0] };
  }
  return null;
}

/**
 * An unnamed remote dependency, or null. Same fixture escape, separate report, because the
 * learner's problem here is that there is nothing to sign up for in the first place.
 */
export function findUnnamedRemoteDependency(text: string): HostedServiceHit | null {
  const s = String(text || '');
  if (!s.trim()) return null;
  if (FIXTURE_RE.test(s) || LOCAL_ALTERNATIVE_RE.test(s)) return null;
  const m = GENERIC_REMOTE_RE.exec(s);
  return m ? { service: 'an unnamed remote service', matched: m[0] } : null;
}
