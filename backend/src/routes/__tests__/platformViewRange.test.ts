/**
 * Byte ranges on the video route.
 *
 * This is not an optimization. Safari, on a Mac and on every iPhone and iPad, sends
 * `Range: bytes=0-1` before it will play anything and refuses a server that answers 200. Since a
 * client is as likely to open the walkthrough on a phone as at a desk, each case below is a
 * device that either plays the video or does not.
 */
import type { Request, Response } from 'express';
import { parseRange, sendVideo } from '../platformBuildRoutes';

const SIZE = 1000;

/**
 * A recorder standing in for Express. Only the four things sendVideo touches.
 * Added 2026-12-14: parseRange was fully covered while the reply it produces was not, so
 * answering 200 to a range request passed every test here. That is the one failure a phone
 * would actually show.
 */
function fakeExchange(rangeHeader?: string): {
  req: Request;
  res: Response;
  seen: { status: number | null; headers: Record<string, string>; bytes: Buffer | null };
} {
  const seen = { status: null as number | null, headers: {} as Record<string, string>, bytes: null as Buffer | null };
  const res = {
    set(k: string, v: string) { seen.headers[k] = v; return res; },
    status(c: number) { seen.status = c; return res; },
    end(b?: Buffer) { seen.bytes = b ?? null; return res; },
  } as unknown as Response;
  const req = { headers: rangeHeader === undefined ? {} : { range: rangeHeader } } as unknown as Request;
  return { req, res, seen };
}

const BODY = Buffer.from('0123456789'.repeat(10)); // 100 bytes

describe('parseRange', () => {
  it('answers null with no header, which is the ordinary whole-file request', () => {
    expect(parseRange(undefined, SIZE)).toBeNull();
  });

  it('reads the probe Safari opens with', () => {
    expect(parseRange('bytes=0-1', SIZE)).toEqual({ start: 0, end: 1 });
  });

  it('reads an open-ended range as "to the last byte"', () => {
    expect(parseRange('bytes=500-', SIZE)).toEqual({ start: 500, end: 999 });
  });

  it('reads a suffix range as the LAST n bytes, not the first', () => {
    expect(parseRange('bytes=-200', SIZE)).toEqual({ start: 800, end: 999 });
  });

  it('clamps an end past the file to the last byte rather than over-reading', () => {
    expect(parseRange('bytes=900-5000', SIZE)).toEqual({ start: 900, end: 999 });
  });

  it('clamps a suffix longer than the file to the whole file', () => {
    expect(parseRange('bytes=-5000', SIZE)).toEqual({ start: 0, end: 999 });
  });

  it('serves the whole file as a range when asked for it', () => {
    expect(parseRange('bytes=0-999', SIZE)).toEqual({ start: 0, end: 999 });
  });

  it('calls a start past the end unsatisfiable, so the answer is 416 and not empty bytes', () => {
    expect(parseRange('bytes=1000-1200', SIZE)).toBe('unsatisfiable');
  });

  it('calls a backwards range unsatisfiable', () => {
    expect(parseRange('bytes=800-200', SIZE)).toBe('unsatisfiable');
  });

  it('calls a zero-length suffix unsatisfiable', () => {
    expect(parseRange('bytes=-0', SIZE)).toBe('unsatisfiable');
  });

  it('ignores a malformed header rather than guessing, so the whole file is sent', () => {
    expect(parseRange('bytes=abc-def', SIZE)).toBeNull();
    expect(parseRange('items=0-1', SIZE)).toBeNull();
    expect(parseRange('bytes=-', SIZE)).toBeNull();
    expect(parseRange('', SIZE)).toBeNull();
  });

  it('ignores a multi-range header rather than answering only its first part', () => {
    expect(parseRange('bytes=0-10,20-30', SIZE)).toBeNull();
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseRange('  bytes=0-1  ', SIZE)).toEqual({ start: 0, end: 1 });
  });
});

describe('sendVideo: the reply a player reacts to', () => {
  it('answers 206 with a Content-Range to the probe Safari opens with', () => {
    const { req, res, seen } = fakeExchange('bytes=0-1');
    sendVideo(req, res, BODY, 'video/mp4', {});
    expect(seen.status).toBe(206);
    expect(seen.headers['Content-Range']).toBe('bytes 0-1/100');
    expect(seen.headers['Content-Length']).toBe('2');
    expect(seen.bytes?.length).toBe(2);
  });

  it('sends the bytes that were asked for, not the start of the file', () => {
    const { req, res, seen } = fakeExchange('bytes=10-14');
    sendVideo(req, res, BODY, 'video/mp4', {});
    expect(seen.status).toBe(206);
    expect(seen.bytes?.toString()).toBe(BODY.subarray(10, 15).toString());
  });

  it('answers 416 with a bytes */size to an unsatisfiable range, never empty 200 bytes', () => {
    const { req, res, seen } = fakeExchange('bytes=500-600');
    sendVideo(req, res, BODY, 'video/mp4', {});
    expect(seen.status).toBe(416);
    expect(seen.headers['Content-Range']).toBe('bytes */100');
    expect(seen.bytes).toBeNull();
  });

  it('answers 200 with the whole file when no range was asked for', () => {
    const { req, res, seen } = fakeExchange();
    sendVideo(req, res, BODY, 'video/mp4', {});
    expect(seen.status).toBe(200);
    expect(seen.headers['Content-Length']).toBe('100');
    expect(seen.bytes?.length).toBe(100);
    expect(seen.headers['Content-Range']).toBeUndefined();
  });

  it('always advertises Accept-Ranges, since a player that does not see it will not ask', () => {
    for (const h of [undefined, 'bytes=0-1', 'bytes=500-600']) {
      const { req, res, seen } = fakeExchange(h);
      sendVideo(req, res, BODY, 'video/mp4', {});
      expect(seen.headers['Accept-Ranges']).toBe('bytes');
    }
  });

  it('carries the content type and the caller headers through on every path', () => {
    for (const h of [undefined, 'bytes=0-1', 'bytes=500-600']) {
      const { req, res, seen } = fakeExchange(h);
      sendVideo(req, res, BODY, 'video/mp4', { 'Access-Control-Allow-Origin': '*' });
      expect(seen.headers['Content-Type']).toBe('video/mp4');
      expect(seen.headers['Access-Control-Allow-Origin']).toBe('*');
    }
  });
});
