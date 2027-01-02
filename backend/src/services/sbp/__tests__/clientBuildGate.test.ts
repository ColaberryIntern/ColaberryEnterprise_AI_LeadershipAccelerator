/** Who counts as a client build, and what a publish of one may do (2026-12-29). */
const mockQuery = jest.fn();
const mockGetIntake = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: any[]) => mockQuery(...a) } }));
jest.mock('../planStore', () => ({ getIntake: (...a: any[]) => mockGetIntake(...a) }));

import { clientPublishDecision, datesComeFromBoard, decideClientPublish, isClientBuild } from '../clientBuildGate';

const row = (over: object = {}) => [{ is_client: true, has_story_tasks: false, published_sha: null, ...over }];
const ask = (expectedSha = 'new', hasApproval = false) => clientPublishDecision('p1', { expectedSha, hasApproval });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGetIntake.mockResolvedValue({ setup_mode: 'platform' });
});
afterEach(() => jest.restoreAllMocks());

describe('the rules', () => {
  const f = (over: object = {}) => ({ isClient: true, marked: true, hasStoryTasks: false, publishedSha: 'live' as string | null, ...over });
  it.each([
    ['a first publish: pages, no tasks', f({ publishedSha: null }), 'new', false, { action: 'allow', loadTasks: false, target: 'latest' }],
    ['the live version again, nothing loaded', f(), 'live', false, { action: 'allow', loadTasks: false, target: 'published' }],
    ['the live version again, stories loaded', f({ hasStoryTasks: true }), 'live', false, { action: 'allow', loadTasks: true, target: 'published' }],
    ['the live version, approved', f(), 'live', true, { action: 'allow', loadTasks: true, target: 'published' }],
    ['a new version, not approved', f(), 'new', false, { action: 'refuse', loadTasks: false, status: 409, errorClass: 'ClientPlanNotApproved' }],
    ['a new version, not approved, stories already loaded', f({ hasStoryTasks: true }), 'new', false, { action: 'refuse', status: 409 }],
    ['a new version, approved', f(), 'new', true, { action: 'allow', loadTasks: true, target: 'latest' }],
    ['not a client', f({ isClient: false }), 'new', false, { client: false, action: 'allow', loadTasks: true, target: 'latest' }],
  ])('%s', (_name, facts, expectedSha, hasApproval, want) => {
    expect(decideClientPublish(facts, { expectedSha, hasApproval })).toMatchObject(want);
  });
});

describe('who is a client', () => {
  it('is the stored answer, never platform mode by itself', async () => {
    mockQuery.mockResolvedValue(row({ is_client: false }));
    await expect(ask()).resolves.toMatchObject({ client: false, action: 'allow', loadTasks: true });
    expect(mockQuery.mock.calls[0][0]).toContain('client_build');
    expect(mockQuery.mock.calls[0][0]).toContain('enterprise_intakes');
    expect(mockQuery.mock.calls[0][0]).not.toContain('setup_mode');
  });
});

describe('whose pages take their dates from the board', () => {
  it.each([
    ['a client built under this process, tasks loaded', { is_marked: true, has_story_tasks: true }, true],
    ['an older client with nothing loaded', { is_marked: false, has_story_tasks: false }, true],
    ['an older client whose tasks were already loaded: their page stays as it is', { is_marked: false, has_story_tasks: true }, false],
    ['not a client', { is_client: false, is_marked: false, has_story_tasks: true }, false],
  ])('%s', async (_n, over, want) => {
    mockQuery.mockResolvedValue(row(over));
    await expect(datesComeFromBoard('p1')).resolves.toBe(want);
    await expect(isClientBuild('p1')).resolves.toBe(!('is_client' in over));
  });
});

describe('when the lookup fails', () => {
  const broken = [['throws', () => mockQuery.mockRejectedValue(new Error('down'))], ['is malformed', () => mockQuery.mockResolvedValue([])]] as const;
  it.each(broken)('and it %s, a platform build is refused with 503 and nothing is published', async (_n, arrange) => {
    arrange();
    await expect(ask('new', true)).resolves.toMatchObject({ action: 'refuse', status: 503, errorClass: 'ClientBuildUnknown', loadTasks: false });
    await expect(datesComeFromBoard('p1')).resolves.toBe(true);
  });
  it('a student build goes ahead', async () => {
    mockQuery.mockRejectedValue(new Error('down'));
    mockGetIntake.mockResolvedValue({ setup_mode: 'student' });
    await expect(ask()).resolves.toMatchObject({ action: 'allow', loadTasks: true });
    await expect(datesComeFromBoard('p1')).resolves.toBe(false);
  });
  it('and the mode cannot be read either, it is refused', async () => {
    mockQuery.mockRejectedValue(new Error('down'));
    mockGetIntake.mockRejectedValue(new Error('down'));
    await expect(ask()).resolves.toMatchObject({ action: 'refuse', status: 503 });
  });
});
