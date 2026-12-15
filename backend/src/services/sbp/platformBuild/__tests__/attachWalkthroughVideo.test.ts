/**
 * Attaching a walkthrough: validated before it is stored, and idempotent on the content.
 *
 * The idempotency cases are the point of this file. An operator checks whether an attach landed
 * by running it again; if that made a second version, the safe move would be the expensive one
 * and nobody would make it.
 */
jest.mock('../../../../config/database', () => ({
  sequelize: { query: jest.fn(), transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn({ tx: 1 })) },
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const { sequelize } = require('../../../../config/database') as { sequelize: { query: jest.Mock } };
import { attachWalkthroughVideo, walkthroughStateFor, sha256Of } from '../attachWalkthroughVideo';
import { WALKTHROUGH_VIDEO_PATH, WALKTHROUGH_CAPTIONS_PATH } from '../walkthroughVideo';

function mp4(fill = 7, size = 64): Buffer {
  return Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftypisom', 'latin1'),
    Buffer.alloc(size - 12, fill),
  ]);
}

const VIDEO = mp4();
const OTHER = mp4(9);
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello\n';
const PROJECT = '11111111-1111-1111-1111-111111111111';

/** `activeArtifact` reads with a SELECT; the insert path uses RETURNING version. */
function withActive(files: Record<string, string> | null, version = 2): void {
  sequelize.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('RETURNING version')) return [{ version: version + 1 }];
    if (sql.includes('SELECT version, files, created_at')) {
      return files ? [{ version, files, created_at: new Date('2026-12-14T00:00:00Z') }] : [];
    }
    if (sql.includes('created_by, files')) {
      return files ? [{ version, bytes: VIDEO.length, created_at: new Date('2026-12-14T00:00:00Z'), created_by: 'walkthrough_attach', files }] : [];
    }
    return [[]];
  });
}

beforeEach(() => withActive(null));

describe('attachWalkthroughVideo', () => {
  it('attaches a valid video and reports the new version and the real byte count', async () => {
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: VTT });
    expect(r).toMatchObject({ ok: true, outcome: 'attached', version: 3, bytes: VIDEO.length });
    if (!r.ok) return;
    expect(r.sha256).toBe(sha256Of(VIDEO));
  });

  it('stores the video base64 and the captions as text, under their fixed paths', async () => {
    await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: VTT });
    const insert = sequelize.query.mock.calls.find((c) => String(c[0]).includes('RETURNING version'))!;
    const files = JSON.parse((insert[1] as { replacements: { files: string } }).replacements.files);
    expect(Buffer.from(files[WALKTHROUGH_VIDEO_PATH], 'base64').equals(VIDEO)).toBe(true);
    expect(files[WALKTHROUGH_CAPTIONS_PATH]).toBe(VTT);
  });

  it('records WHO attached it, because this artifact has no run to point back to', async () => {
    await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: null, createdBy: 'ali_cli' });
    const insert = sequelize.query.mock.calls.find((c) => String(c[0]).includes('RETURNING version'))!;
    const reps = (insert[1] as { replacements: Record<string, unknown> }).replacements;
    expect(reps.createdBy).toBe('ali_cli');
    expect(reps.runId).toBeNull();
    expect(reps.planVersion).toBeNull();
    expect(reps.bytes).toBe(VIDEO.length);
  });

  it('attaching the SAME video twice writes nothing the second time', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64') });
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: null });
    expect(r).toMatchObject({ ok: true, outcome: 'unchanged', version: 2 });
    expect(sequelize.query.mock.calls.some((c) => String(c[0]).includes('RETURNING version'))).toBe(false);
  });

  it('a DIFFERENT video makes a new version', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64') });
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: OTHER.toString('base64'), captions: null });
    expect(r).toMatchObject({ ok: true, outcome: 'attached', version: 3 });
  });

  it('the same video with NEW captions makes a new version, not "unchanged"', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64') });
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: VTT });
    expect(r).toMatchObject({ ok: true, outcome: 'attached' });
  });

  it('the same video with captions REMOVED makes a new version too', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64'), [WALKTHROUGH_CAPTIONS_PATH]: VTT });
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: null });
    expect(r).toMatchObject({ ok: true, outcome: 'attached' });
  });

  it('the same video AND the same captions is still unchanged', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64'), [WALKTHROUGH_CAPTIONS_PATH]: VTT });
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: VIDEO.toString('base64'), captions: VTT });
    expect(r).toMatchObject({ ok: true, outcome: 'unchanged' });
  });

  it('refuses bytes that are not a video, and writes nothing at all', async () => {
    const r = await attachWalkthroughVideo({
      projectId: PROJECT, videoBase64: Buffer.from('<html>', 'utf8').toString('base64'), captions: null,
    });
    expect(r.ok).toBe(false);
    expect(sequelize.query).not.toHaveBeenCalled();
  });

  it('refuses before it reads, so a bad file never even looks up the current version', async () => {
    const r = await attachWalkthroughVideo({ projectId: PROJECT, videoBase64: 'not base64 !!', captions: null });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems[0].problem).toContain('base64');
    expect(sequelize.query).not.toHaveBeenCalled();
  });
});

describe('walkthroughStateFor', () => {
  it('reports the active version, its size and whether it has captions', async () => {
    withActive({ [WALKTHROUGH_VIDEO_PATH]: VIDEO.toString('base64'), [WALKTHROUGH_CAPTIONS_PATH]: VTT });
    expect(await walkthroughStateFor(PROJECT)).toEqual({
      version: 2,
      bytes: VIDEO.length,
      hasCaptions: true,
      createdAt: '2026-12-14T00:00:00.000Z',
      createdBy: 'walkthrough_attach',
    });
  });

  it('says there is no walkthrough rather than inventing an empty one', async () => {
    withActive(null);
    expect(await walkthroughStateFor(PROJECT)).toBeNull();
  });
});
