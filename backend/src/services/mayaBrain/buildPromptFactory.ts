/**
 * OH1i (T3): the build-prompt factory.
 *
 * Ali (MAYA_CONTENT_BRAIN.html): "A build prompt is not a tip. It is a complete brief that,
 * pasted into Claude or ChatGPT, builds something real and sophisticated. Ideas come from what
 * builders are sharing right now; every prompt is test-built before Maya sends it."
 *
 *   1. read   the most viral "someone built X" signals of the last week (openclaw_signals)
 *   2. write  an AI turns one idea into a full build prompt: a role, plan first, build steps,
 *             hardening, and a runnable proof
 *   3. check  structuralCheck: all four sections, a concrete stack, a runnable acceptance test,
 *             no banned words. A prompt that fails is dropped, never stored
 *   4. store  a DRAFT row in maya_brain_items, test_build_status 'pending'
 *
 * What it does NOT do: run the prompt with an agent. That real test-build is a person's job
 * for now (they run it, then mark it passed or failed in the admin API), and nothing reaches a
 * learner until they have AND someone approved it. The AI call, the signal reader and the
 * writer are all injected, so tests run with stubs and no network.
 */
import { findBannedCopy, bannedCopyInstruction } from '../content/bannedCopyMatch';
import { BANNED_COPY_RULES } from '../content/bannedCopyRule';
import { viralityScore, isBuildSignal } from './viralSignals';
import { createDraft, defaultQuery, type BrainItem, type Query } from './mayaBrainItems';
import { findHostedServiceDependency, findUnnamedRemoteDependency } from './hostedServiceLexicon';

export interface FactorySignal {
  id: string;
  platform: string;
  source_url: string;
  title: string;
  content_excerpt: string | null;
  details: Record<string, any> | null;
  created_at?: string | Date;
}

export interface DraftedPrompt {
  title: string;
  prompt: string;
  stack: string[];
  acceptance_test: string;
}

/** system, user -> raw model text. Injected; the default uses the instrumented OpenAI client. */
export type CompleteFn = (system: string, user: string) => Promise<string>;

export const SECTION_LABELS = ['Plan first', 'Build', 'Make it solid', 'Prove it'] as const;

const VAGUE_STACK = /^(any|anything|your choice|whatever|a framework|a database|a language|some library|tbd|n\/a)$/i;
const COMMAND_RE = /(`[^`]{3,}`|\b(npm|npx|pnpm|yarn|node|python3?|pytest|pip|uv|go test|go run|cargo|docker|make|curl|deno|bun)\b)/i;
const EXPECT_RE = /\b(expect|expected|should|must|passes|returns|shows|prints)\b/i;

/**
 * Words that name a result the FEATURE produced: data, a record, a value, a file.
 *
 * Presence words are deliberately absent. "the server is running", "the page loads",
 * "it displays the interface" are all satisfied by a process merely being up, which is
 * not evidence that the thing it was built to do works. Two prompts that passed their
 * human test-build in December 2026 had exactly that proof step, and in both cases the
 * controls that actually tested the feature had to be written by the reviewer rather
 * than the prompt. A proof step that cannot fail on a broken build is not a proof.
 */
const RESULT_RE = /\b(store|stores|stored|save|saves|saved|write|writes|written|logged|recorded|returns?|contains?|output|outputs|row|rows|record|records|equal|equals|match|matches|exit code|status code|file|files|download|downloads|downloaded|count|value|values)\b/i;

/**
 * Expectations that a build whose feature does nothing would still satisfy.
 *
 * This is only half the rule. On its own a positive vocabulary cannot be complete: the
 * first version of RESULT_RE rejected the suite's own strong fixture, whose proof is
 * "the download should be an animated GIF under 10 MB", a perfectly good result that
 * happened to use words the list did not hold. So the check fires only where a liveness
 * claim is present AND no result claim is, which is exactly the shape of the two weak
 * proof steps seen in production, and leaves an unfamiliar but genuine proof alone.
 */
const LIVENESS_RE = /\b(is running|should start|starts|should load|loads|should open|opens|is up|no errors?|without errors?|should show the (?:interface|page|ui|screen|form|app|dashboard))\b/i;

/**
 * Credentials a learner would have to go and obtain before the acceptance test can run.
 *
 * The old rule banned only a service they would have to BUY, which let through every
 * credential that costs nothing and still gates you: a Google Cloud project with an OAuth
 * consent screen, a reviewed Google Ads developer token, a Slack app token.
 *
 * The long phrasing is deliberate. The obvious one-word adjective for "costs nothing" is
 * banned copy under 40 TAC 807.172(d), and the outbound-copy baseline scan reads STRING
 * LITERALS, so the instruction text below cannot use it. Checked rather than assumed:
 * appending that word in a string literal fails the scan, while appending it in a line
 * comment or a block comment does not. Comments are therefore safe, but the wording is
 * kept consistent in both places so nobody copies the banned word from here into a string.
 *
 * Those are the single largest
 * cause of a drafted prompt failing its test-build, because the prompt reads as
 * complete and then cannot be run by anyone who does not already hold the account.
 */
const CREDENTIAL_RE = /\b(api key|api token|access token|auth token|oauth|client secret|client id|developer token|service account|credentials?|sign ?up for|register an? (?:app|account)|app (?:review|approval))\b/i;
const MIN_PROMPT_CHARS = 500;
const MAX_PROMPT_CHARS = 6000;

/**
 * The structural test-build: can this prompt plausibly build something real? Pure. Returns the
 * problems in plain words; empty means it passes. It is a gate in front of a human, not a
 * replacement for one: a prompt that passes here still waits for a real agent test-build.
 */
export function structuralCheck(d: Partial<DraftedPrompt> | null | undefined): string[] {
  const problems: string[] = [];
  const prompt = String(d?.prompt || '');
  const title = String(d?.title || '');
  if (!title.trim()) problems.push('no title');
  if (prompt.length < MIN_PROMPT_CHARS) problems.push(`too short to build anything real (${prompt.length} chars, need ${MIN_PROMPT_CHARS})`);
  if (prompt.length > MAX_PROMPT_CHARS) problems.push(`too long to paste (${prompt.length} chars, max ${MAX_PROMPT_CHARS})`);
  if (!/^\s*you are an?\s+\S+/i.test(prompt)) problems.push('missing the role ("You are a ...") at the start');

  let at = -1;
  for (const label of SECTION_LABELS) {
    const re = new RegExp(`(^|\\n)\\s*\\d\\.\\s*${label.replace(/ /g, '\\s+')}\\s*:`, 'i');
    const m = re.exec(prompt);
    if (!m) { problems.push(`missing section "${label}"`); continue; }
    if (m.index < at) problems.push(`section "${label}" is out of order`);
    at = m.index;
  }
  if (!/wait for my (ok|okay|approval|go[- ]ahead)/i.test(prompt)) problems.push('plan-first does not wait for approval before building');

  const stack = Array.isArray(d?.stack) ? d!.stack.map((s) => String(s).trim()).filter(Boolean) : [];
  const concrete = stack.filter((s) => !VAGUE_STACK.test(s) && prompt.toLowerCase().includes(s.toLowerCase()));
  if (concrete.length === 0) problems.push('no concrete stack named in the prompt (e.g. a real library or framework)');

  const accept = String(d?.acceptance_test || '');
  const proveIdx = prompt.search(/\d\.\s*Prove\s+it\s*:/i);
  const proveText = proveIdx >= 0 ? prompt.slice(proveIdx) : '';
  if (!COMMAND_RE.test(accept) || !EXPECT_RE.test(accept)) {
    problems.push('acceptance test is not runnable (needs a command and an expected result)');
  }
  if (proveText && !COMMAND_RE.test(proveText)) problems.push('"Prove it" gives no command to run');

  // The proof must exercise the feature, not just show the program is up.
  if (accept && LIVENESS_RE.test(accept) && !RESULT_RE.test(accept)) {
    problems.push('acceptance test only proves the program starts; it must name a result the feature produces (a row stored, a value returned, a file written, a count, an exit code)');
  }

  // A proof nobody can run is not a proof. Checked across the whole prompt, because the
  // credential is usually introduced in "Plan first" and then relied on in "Prove it".
  const credential = CREDENTIAL_RE.exec(`${prompt}\n${accept}`);
  if (credential) {
    problems.push(`needs a credential the learner would have to obtain ("${credential[0]}"); use local or open data so the acceptance test runs for anyone`);
  }

  // The other way a prompt becomes unrunnable: it leans on something remote without saying
  // the learner needs an account, so no credential word appears and the credential rule
  // above never fires. Both of these clear the moment the prompt ships a fixture.
  const hosted = findHostedServiceDependency(`${prompt}\n${accept}`);
  if (hosted) {
    problems.push(`depends on ${hosted.service} ("${hosted.matched}"), which nobody can call without an account; ship a small recorded fixture of its responses, or name a local tool instead`);
  }
  const unnamed = findUnnamedRemoteDependency(`${prompt}\n${accept}`);
  if (unnamed) {
    problems.push(`leans on ${unnamed.service} ("${unnamed.matched}"); the learner reaches that step with nothing to call, so name the exact service and ship a fixture for it`);
  }

  const hits = findBannedCopy(`${title}\n${prompt}`, BANNED_COPY_RULES);
  if (hits.length) problems.push(`banned word: ${hits.map((h) => h.text).join(', ')}`);
  return problems;
}

/** "Show HN: X (Hacker News, 412 points)" - the credit line a learner sees. */
export function sourceLabel(s: FactorySignal): string {
  const d = s.details || {};
  const where: Record<string, string> = {
    hackernews: 'Hacker News', github: 'GitHub', devto: 'dev.to', producthunt: 'Product Hunt', youtube: 'YouTube', hashnode: 'Hashnode',
  };
  const count = s.platform === 'hackernews' ? (d.points != null ? `${d.points} points` : '')
    : s.platform === 'github' ? (d.stars != null ? `${d.stars} stars` : '')
    : s.platform === 'devto' || s.platform === 'hashnode' ? (d.positive_reactions_count != null ? `${d.positive_reactions_count} reactions` : '')
    : s.platform === 'producthunt' ? (d.votes_count != null ? `${d.votes_count} upvotes` : '')
    : s.platform === 'youtube' ? (d.view_count != null ? `${d.view_count} views` : '') : '';
  const meta = [where[s.platform] || s.platform, count].filter(Boolean).join(', ');
  return `${String(s.title || '').slice(0, 200)} (${meta})`.slice(0, 300);
}

export function factorySystemPrompt(): string {
  return [
    'You write build prompts for working professionals learning to build with AI.',
    'A build prompt is a complete brief that, pasted into Claude or ChatGPT, builds something real and sophisticated',
    '(not a toy, not a tip). You are given one thing a builder recently shared publicly. Write a prompt that has the',
    'learner build their OWN version of the idea, useful at work, in an afternoon.',
    '',
    'The prompt MUST follow this skeleton exactly. Each of the four headings starts its own line and is',
    'spelled and punctuated as shown, as plain text: no bold, no hashes, no bullet before the number.',
    '',
    'You are a senior <kind of> engineer. <One sentence saying what to build.>',
    '',
    '1. Plan first: <the files, the libraries and the steps.> Wait for my OK before writing code.',
    '',
    '2. Build: <the concrete features, in order.>',
    '',
    '3. Make it solid: <error handling, limits, edge cases, and keeping it responsive or safe.>',
    '',
    '4. Prove it: <a short manual test, plus the exact commands to run it locally and what each should show.>',
    '',
    'Explain each decision in one sentence as you go.',
    '',
    'Name a concrete stack (real libraries and frameworks), and name each one in the prompt text as well as in the',
    'stack field. American spelling.',
    '',
    'EVERY LIBRARY YOU NAME MUST ITSELF DO THE JOB YOU GIVE IT. Before you name one for a step, say to yourself',
    'what its actual entry point for that step is called. If you cannot name the function, you do not know that it',
    'can do it, and you must name a different library or drop the step. The failure this prevents is naming the',
    'library that is merely nearby: OpenCV writes video but cannot capture a screen, so it needs mss or ffmpeg',
    'beside it; PyDub edits audio but cannot record it, so it needs sounddevice; a detector is not a segmenter.',
    'A prompt that hands a step to a library with no entry point for it is discarded, because the learner follows',
    'the plan, reaches that step and finds there is nothing to call.',
    '',
    'THE LEARNER MUST BE ABLE TO RUN IT WITH NO ACCOUNT ANYWHERE. Never require a credential they would have to go',
    'and obtain: not a paid service, and equally not one that costs nothing but still gates them, such as an API',
    'key, an OAuth client, a service account, a reviewed developer token or an app that needs approval.',
    'Prefer local or open-source tools,',
    'local files, and data the learner already has. Where the idea only makes sense against a hosted service, have',
    'the prompt ship a small recorded fixture of that service\'s responses and let the learner swap in their own',
    'account later, so the acceptance test runs for anyone on day one.',
    '',
    'NAMING A HOSTED SERVICE WITHOUT A FIXTURE IS THE SAME MISTAKE WEARING A DIFFERENT HAT. Google Ads, Slack,',
    'the YouTube Data API, Stripe, OpenAI and their kind all refuse anonymous callers, so a prompt that calls one',
    'and ships no recorded responses cannot be run by the learner, whether or not the words "API key" appear.',
    'And NEVER leave the service unnamed: "various cloud provider APIs" is worse than naming one, because the',
    'learner reaches that step with nothing at all to call and no sign-up page to go to. Name the exact service,',
    'and ship the fixture beside it.',
    '',
    'Section 1 must contain the words "Wait for my OK" before any building happens. A plan that starts building',
    'without them is discarded.',
    '',
    'Both "4. Prove it:" and the acceptance_test field must carry at least one runnable command in backticks, for',
    'example `npm run dev` or `pytest -q`. The acceptance_test must also say what that command should show, in the',
    'word "should": "check that it works" is not an acceptance test, and a prompt without one is discarded.',
    '',
    'THE PROOF MUST EXERCISE THE FEATURE, NOT JUST START THE PROGRAM. Write the proof step so that it FAILS if the',
    'feature is broken. "the server should start", "the page should load", "it should show the interface" are all',
    'true of a build whose actual feature does nothing, so none of them counts. Name a result the feature produced',
    'and say what it should be: a row stored and read back, a value returned, a file written, a count, an exit code,',
    'a specific error refused. The shape to aim for is "do X, then check Y, which should be Z".',
    '',
    'Good:  "Run `python app.py`, POST one invoice, then `SELECT * FROM invoices;` should return exactly that row."',
    'Bad:   "Run `python app.py`, which should show a message saying the server is running."',
    '',
    'An acceptance_test whose only expectation is that something starts, runs, loads or displays is discarded.',
    '',
    bannedCopyInstruction(BANNED_COPY_RULES, 'a prompt that breaks one is discarded'),
    '',
    'Reply with JSON only: {"title": "<6-10 word title>", "prompt": "<the full prompt>", "stack": ["<library>", ...],',
    '"acceptance_test": "<the command in backticks, and what it should show>"}',
  ].join('\n');
}

export function factoryUserPrompt(s: FactorySignal): string {
  return [
    `WHAT A BUILDER SHARED (${s.platform}): ${s.title}`,
    s.content_excerpt ? `THEIR DESCRIPTION: ${String(s.content_excerpt).slice(0, 600)}` : '',
    `SOURCE: ${s.source_url}`,
  ].filter(Boolean).join('\n');
}

export function parseDraft(raw: string): DraftedPrompt | null {
  try {
    const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const j = JSON.parse(cleaned);
    if (!j || typeof j !== 'object') return null;
    return {
      title: String(j.title || ''),
      prompt: String(j.prompt || ''),
      stack: Array.isArray(j.stack) ? j.stack.map(String) : [],
      acceptance_test: String(j.acceptance_test || ''),
    };
  } catch {
    return null;
  }
}

export const defaultComplete: CompleteFn = async (system, user) => {
  const { getInstrumentedOpenAI } = await import('../openaiInstrumented');
  const { getSetting } = await import('../settingsService');
  const { env } = await import('../../config/env');
  const client = getInstrumentedOpenAI({ agent_id: 'maya_build_prompt_factory', prompt_version: 'build-prompt-v1' });
  const model = (await getSetting('ai_model')) || env.aiModel;
  const r = await client.chat.completions.create({
    model, temperature: 0.6, max_tokens: 2000,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  });
  return r.choices[0]?.message?.content || '';
};

/** The week's build ideas, most viral first, minus those the shelf already has a row for. */
export async function readTopBuildSignals(
  opts: { limit?: number; days?: number; query?: Query } = {},
): Promise<Array<FactorySignal & { virality: number }>> {
  const q = opts.query ?? defaultQuery;
  const rows = await q<FactorySignal>(
    `SELECT s.id, s.platform, s.source_url, s.title, s.content_excerpt, s.details, s.created_at
       FROM openclaw_signals s
      WHERE s.created_at > NOW() - make_interval(days => CAST(:days AS int))
        AND s.platform IN ('hackernews', 'github', 'devto', 'producthunt', 'youtube', 'hashnode')
        AND NOT EXISTS (SELECT 1 FROM maya_brain_items b WHERE b.kind = 'build_prompt' AND b.signal_id = s.id)
      ORDER BY s.created_at DESC
      LIMIT 5000`,
    { days: Math.max(1, Math.floor(opts.days ?? 7)) },
  );
  return rows
    .filter((s) => isBuildSignal({ platform: s.platform, title: s.title, content_excerpt: s.content_excerpt || '', details: s.details || {} }))
    .map((s) => ({ ...s, virality: viralityScore(s.platform, s.details || {}) }))
    .filter((s) => s.virality > 0)
    .sort((a, b) => b.virality - a.virality)
    .slice(0, opts.limit ?? 3);
}

export interface FactoryOutcome {
  signal_id: string;
  source_url: string;
  virality: number;
  result: 'drafted' | 'rejected' | 'duplicate' | 'error' | 'would_draft';
  problems: string[];
  title?: string;
  item_id?: string;
}

export interface FactoryDeps {
  readSignals: () => Promise<Array<FactorySignal & { virality: number }>>;
  complete: CompleteFn;
  saveDraft: (input: Parameters<typeof createDraft>[0]) => Promise<BrainItem | null>;
}

/**
 * The factory entry point. `dryRun` composes and checks but stores nothing. Every outcome is
 * returned (and the caller prints it), including rejected prompts and why.
 */
export async function runBuildPromptFactory(
  opts: { dryRun?: boolean; limit?: number; deps?: Partial<FactoryDeps> } = {},
): Promise<FactoryOutcome[]> {
  const deps: FactoryDeps = {
    readSignals: () => readTopBuildSignals({ limit: opts.limit ?? 3 }),
    complete: defaultComplete,
    saveDraft: (input) => createDraft(input),
    ...(opts.deps || {}),
  };
  const out: FactoryOutcome[] = [];
  const signals = await deps.readSignals();
  for (const s of signals) {
    const base = { signal_id: s.id, source_url: s.source_url, virality: s.virality };
    try {
      const draft = parseDraft(await deps.complete(factorySystemPrompt(), factoryUserPrompt(s)));
      const problems = draft ? structuralCheck(draft) : ['the model did not return the JSON shape'];
      if (!draft || problems.length) { out.push({ ...base, result: 'rejected', problems, title: draft?.title }); continue; }
      if (opts.dryRun) { out.push({ ...base, result: 'would_draft', problems: [], title: draft.title }); continue; }
      const notes = [
        'Structural check passed: role, plan first, build, make it solid, prove it; concrete stack; runnable acceptance test; no banned words.',
        `Stack: ${draft.stack.join(', ')}`,
        `Acceptance test: ${draft.acceptance_test}`,
        'Agent test-build NOT run yet: a person must run this prompt and mark it passed or failed before it can be approved.',
      ].join('\n');
      const row = await deps.saveDraft({
        kind: 'build_prompt', title: draft.title, body: draft.prompt, source_url: s.source_url,
        source_label: sourceLabel(s), virality: s.virality, signal_id: s.id, test_build_notes: notes,
      });
      out.push(row ? { ...base, result: 'drafted', problems: [], title: draft.title, item_id: row.id } : { ...base, result: 'duplicate', problems: [] });
    } catch (err: any) {
      out.push({ ...base, result: 'error', problems: [String(err?.message || err)] });
    }
  }
  return out;
}
