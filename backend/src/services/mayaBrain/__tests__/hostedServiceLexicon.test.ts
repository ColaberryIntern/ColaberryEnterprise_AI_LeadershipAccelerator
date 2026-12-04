import {
  findHostedServiceDependency,
  findUnnamedRemoteDependency,
  HOSTED_SERVICES,
} from '../hostedServiceLexicon';

/**
 * Every REJECT case below is a verbatim sentence from a build prompt that was drafted by the
 * live factory, passed every check it had at the time, and then failed a hand test-build.
 * Every ACCEPT case is taken from one of the four prompts that passed a hand test-build, or
 * is a control written to pin a specific false positive this rule must not produce.
 *
 * Invented examples were deliberately not used: the first version of the rule looked correct
 * against made-up text and still missed the GPU Management CLI entirely, because that prompt
 * never names a service at all.
 */
describe('findHostedServiceDependency: the named-service cases that failed a hand build', () => {
  it('catches the YouTube Data API', () => {
    const hit = findHostedServiceDependency('The steps will include: - Set up Google API credentials for YouTube Data API access.');
    expect(hit).not.toBeNull();
    expect(hit!.service).toBe('the YouTube Data API');
  });

  it('catches Slack in the support inbox prompt', () => {
    const hit = findHostedServiceDependency('Build a unified support inbox that aggregates messages from various channels like email, Slack, and WhatsApp, with a simple interface for responding and managing tickets.');
    expect(hit).not.toBeNull();
    expect(hit!.service).toBe('Slack');
  });

  it('catches Google Ads in the ad manager prompt', () => {
    const hit = findHostedServiceDependency('Build a local application that analyzes your Google Ads and Meta Ads performance using data from Google Analytics 4 (GA4), Google Tag Manager, and Google Search Console.');
    expect(hit).not.toBeNull();
    expect(hit!.service).toBe('Google Ads');
  });

  it('reports which service matched, so the rejection tells the author what to change', () => {
    const hit = findHostedServiceDependency('Post the summary to a Notion database each morning.');
    expect(hit).toEqual({ service: 'Notion', matched: 'Notion' });
  });
});

describe('findUnnamedRemoteDependency: the failure a name list can never catch', () => {
  it('catches the GPU CLI, which names no service at all', () => {
    const hit = findUnnamedRemoteDependency('Build a command-line interface (CLI) tool that helps users manage and switch between available GPU resources from different cloud providers for their machine learning tasks.');
    expect(hit).not.toBeNull();
    expect(hit!.service).toBe('an unnamed remote service');
  });

  it('catches the same idea phrased as the provider APIs', () => {
    expect(findUnnamedRemoteDependency("implement functions to check available GPUs from various cloud providers' APIs")).not.toBeNull();
    expect(findUnnamedRemoteDependency('call a third-party API to fetch the prices')).not.toBeNull();
  });

  it('is silent on a prompt with no remote dependency at all', () => {
    expect(findUnnamedRemoteDependency('Read the CSV from disk and print the five largest rows.')).toBeNull();
  });
});

describe('CONTROLS: prompts that passed a hand build must not be rejected', () => {
  it('does not reject the code review evaluator, which scores a LOCAL repository', () => {
    const real = "Plan first: Create a Python script that will require the 'gitpython' and 'pandas' libraries. The script will take a list of merged PRs from a local Git repository.";
    expect(findHostedServiceDependency(real)).toBeNull();
    expect(findUnnamedRemoteDependency(real)).toBeNull();
  });

  it('does not treat plain git or a local clone as the GitHub API', () => {
    expect(findHostedServiceDependency('Clone the repo with git and walk the commits with GitPython.')).toBeNull();
  });

  it('does reject the GitHub API, which is the part that needs an account', () => {
    expect(findHostedServiceDependency('Fetch the pull requests through the GitHub API.')).not.toBeNull();
    expect(findHostedServiceDependency('Use Octokit to list the issues.')).not.toBeNull();
  });

  it('does not reject a local database server', () => {
    expect(findHostedServiceDependency('Store the rows in MongoDB running locally in Docker.')).toBeNull();
    expect(findHostedServiceDependency('Store the rows in Postgres.')).toBeNull();
  });

  it('does reject MongoDB Atlas, which is the hosted one', () => {
    expect(findHostedServiceDependency('Store the rows in MongoDB Atlas.')).not.toBeNull();
  });
});

describe('the fixture escape, which is the whole point of the rule', () => {
  it('allows a hosted service when the prompt ships recorded responses', () => {
    const withFixture = 'Analyze your Google Ads performance. The repo includes a recorded sample response so the test runs with no account, and you can swap in your own later.';
    expect(findHostedServiceDependency(withFixture)).toBeNull();
  });

  it('allows an unnamed remote dependency when a fixture is shipped', () => {
    expect(findUnnamedRemoteDependency("check prices from various cloud providers' APIs, using the sample JSON committed in fixtures/")).toBeNull();
  });

  it('allows a local model instead of a hosted one', () => {
    expect(findHostedServiceDependency('Summarize each note with a local model served by Ollama, not OpenAI.')).toBeNull();
  });

  it('rejects the same sentence once the local escape is removed', () => {
    expect(findHostedServiceDependency('Summarize each note with OpenAI.')).not.toBeNull();
  });
});

describe('the lexicon itself', () => {
  it('every entry has a name and a case-insensitive pattern', () => {
    for (const { name, re } of HOSTED_SERVICES) {
      expect(name.trim().length).toBeGreaterThan(0);
      expect(re.flags).toContain('i');
    }
  });

  it('holds no duplicate service names', () => {
    const names = HOSTED_SERVICES.map((h) => h.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('returns null on empty or missing input rather than throwing', () => {
    expect(findHostedServiceDependency('')).toBeNull();
    expect(findHostedServiceDependency('   ')).toBeNull();
    expect(findUnnamedRemoteDependency('')).toBeNull();
  });
});
