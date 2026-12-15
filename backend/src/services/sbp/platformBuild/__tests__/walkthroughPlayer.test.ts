/**
 * The player page: the one page under a view link that we wrote rather than a model.
 *
 * Two things are load-bearing and are tested as such. The transcript must carry every word even
 * when the caption track does not load, because that track is a CORS fetch from an opaque origin
 * and is the most fragile thing on the page. And `crossorigin` must appear only when there IS a
 * track, because setting it otherwise turns the video itself into a CORS request for no reason.
 */
import { walkthroughPlayerHtml, transcriptFromVtt, escapeHtml } from '../walkthroughPlayer';

const VTT = [
  'WEBVTT',
  '',
  '1',
  '00:00:00.000 --> 00:00:06.400',
  'Your team opens six workspaces in a browser.',
  '',
  '2',
  '00:00:06.400 --> 00:00:12.000',
  'Two jobs run with no screen at all.',
  '',
].join('\n');

describe('transcriptFromVtt', () => {
  it('reads cue timings and text', () => {
    expect(transcriptFromVtt(VTT)).toEqual([
      { at: '0:00', text: 'Your team opens six workspaces in a browser.' },
      { at: '0:06', text: 'Two jobs run with no screen at all.' },
    ]);
  });

  it('skips the WEBVTT header, NOTE and STYLE blocks', () => {
    const vtt = `WEBVTT\n\nNOTE this is a comment\n\nSTYLE\n::cue { color: red }\n\n00:00:01.000 --> 00:00:02.000\nOnly this.\n`;
    expect(transcriptFromVtt(vtt)).toEqual([{ at: '0:01', text: 'Only this.' }]);
  });

  it('joins a cue that wraps over two lines into one readable line', () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nfirst half\nsecond half\n';
    expect(transcriptFromVtt(vtt)).toEqual([{ at: '0:01', text: 'first half second half' }]);
  });

  it('strips cue markup rather than letting it reach the page as text', () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Narrator>hello</v>\n';
    expect(transcriptFromVtt(vtt)).toEqual([{ at: '0:01', text: 'hello' }]);
  });

  it('shows hours only when there are hours', () => {
    const vtt = 'WEBVTT\n\n01:02:03.000 --> 01:02:04.000\nlate\n';
    expect(transcriptFromVtt(vtt)).toEqual([{ at: '1:02:03', text: 'late' }]);
  });

  it('drops a block with no timing line instead of guessing one', () => {
    expect(transcriptFromVtt('WEBVTT\n\njust an identifier\n')).toEqual([]);
  });

  it('survives an empty file', () => {
    expect(transcriptFromVtt('')).toEqual([]);
  });
});

describe('escapeHtml', () => {
  it('escapes every character that could close a tag or an attribute', () => {
    expect(escapeHtml(`<a href="x" title='y'>&`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;');
  });
});

describe('walkthroughPlayerHtml', () => {
  const base = {
    title: 'Kahn Mechanical',
    videoHref: 'video.mp4',
    captionsHref: 'captions.vtt',
    captionsVtt: VTT,
    productDemoHref: '../product-demo/',
  };

  it('is a complete HTML document with the project in its title', () => {
    const html = walkthroughPlayerHtml(base);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Kahn Mechanical walkthrough</title>');
    expect(html).toContain('Kahn Mechanical: your walkthrough');
  });

  it('plays the video with controls', () => {
    expect(walkthroughPlayerHtml(base)).toContain('<video controls');
  });

  it('carries a default captions track when captions exist', () => {
    const html = walkthroughPlayerHtml(base);
    expect(html).toContain('kind="captions"');
    expect(html).toContain('src="captions.vtt"');
  });

  it('sets crossorigin ONLY when there is a track to fetch', () => {
    expect(walkthroughPlayerHtml(base)).toContain('crossorigin="anonymous"');
    expect(walkthroughPlayerHtml({ ...base, captionsHref: null })).not.toContain('crossorigin');
  });

  it('renders the transcript, so every word survives a track that will not load', () => {
    const html = walkthroughPlayerHtml(base);
    expect(html).toContain('Your team opens six workspaces in a browser.');
    expect(html).toContain('Two jobs run with no screen at all.');
    expect(html).toContain('0:00');
  });

  it('leaves the transcript out entirely when there are no captions', () => {
    const html = walkthroughPlayerHtml({ ...base, captionsHref: null, captionsVtt: null });
    expect(html).not.toContain('What it says');
  });

  it('links back to the presentation when there is one, and omits the link when there is not', () => {
    expect(walkthroughPlayerHtml(base)).toContain('Back to the presentation');
    expect(walkthroughPlayerHtml({ ...base, productDemoHref: null })).not.toContain('Back to the presentation');
  });

  it('ships no script of its own: nothing on this page can be made to run', () => {
    expect(walkthroughPlayerHtml(base)).not.toContain('<script');
  });

  it('escapes a company name that contains markup rather than rendering it', () => {
    const html = walkthroughPlayerHtml({ ...base, title: '<img src=x onerror=alert(1)>' });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('escapes transcript text, because captions come from a generated file', () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&amp; then "quoted"\n';
    const html = walkthroughPlayerHtml({ ...base, captionsVtt: vtt });
    expect(html).toContain('&amp;amp; then &quot;quoted&quot;');
  });

  it('keeps the hrefs relative, so a signed base is never baked into stored HTML', () => {
    const html = walkthroughPlayerHtml(base);
    expect(html).not.toContain('/api/platform-view/');
    expect(html).toContain('src="video.mp4"');
  });
});
