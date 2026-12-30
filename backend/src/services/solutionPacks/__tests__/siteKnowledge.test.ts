import { extractHours, MAX_KNOWLEDGE_CHARS, readSite, sameSite, siteKeyOf } from '../siteKnowledge';

/** SP1.2: website knowledge. Fetching itself is companySiteFetch's (already tested); this is what we do with pages. */
const page = (url: string, text: string) => ({ url, title: '', description: '', text });

describe('siteKnowledge', () => {
  it('keys a site by hostname without www', () => {
    expect(siteKeyOf('https://www.Agency.example.com/about')).toBe('agency.example.com');
    expect(siteKeyOf('agency.example.com')).toBe('agency.example.com');
    expect(siteKeyOf('')).toBeNull();
    expect(siteKeyOf('http://192.0.2.10')).toBeNull();
  });

  it('reads the homepage plus about, contact and services, dropping duplicates', async () => {
    const seen: string[] = [];
    const r = await readSite('https://agency.example.com', async (u) => {
      seen.push(u);
      return u.endsWith('/contact') ? page(u, 'Home text') : page(u, `text of ${u}`);
    });
    expect(seen).toEqual(['https://agency.example.com/', 'https://agency.example.com/about', 'https://agency.example.com/contact', 'https://agency.example.com/services']);
    expect(r?.pages).toHaveLength(4);
  });

  it('drops a page that redirected off the site', async () => {
    const r = await readSite('https://agency.example.com', async (u) => (u.endsWith('/about') ? page('https://elsewhere.example.net/', 'off site') : page(u, `text ${u}`)));
    expect(r?.text).not.toContain('off site');
    expect(sameSite('https://sub.agency.example.com/', 'agency.example.com')).toBe(true);
    expect(sameSite('https://agency.example.com.evil.example/', 'agency.example.com')).toBe(false);
  });

  it('caps the stored text and returns null when nothing was readable', async () => {
    const r = await readSite('https://agency.example.com', async (u) => page(u, `${u} ${'x'.repeat(9000)}`));
    expect(r!.text.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_CHARS);
    expect(await readSite('https://agency.example.com', async () => null)).toBeNull();
  });

  it('extracts stated office hours', () => {
    expect(extractHours('Hours: Mon-Fri 9am-5pm, Sat 10am-2pm. Call us.')).toBe('Mon-Fri 9am-5pm; Sat 10am-2pm');
    expect(extractHours('We are here for you.')).toBeNull();
  });
});
