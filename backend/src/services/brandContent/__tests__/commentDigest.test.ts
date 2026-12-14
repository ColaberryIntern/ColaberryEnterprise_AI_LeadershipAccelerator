import fs from 'fs';
import path from 'path';
import { commentLinks, commentSection, COMMENT_LINKS_MAX } from '../commentDigest';

const row = (network: 'youtube' | 'linkedin', url: string, at: string, label: string | null = 'The Split') => ({ network, url, published_at: at, label });

describe('comment digest (BE6.4, BCE-47)', () => {
  it('lists links newest first, without duplicates, at most 10', () => {
    const links = commentLinks([
      row('linkedin', 'https://www.linkedin.com/feed/update/urn:li:share:1', '2026-12-10T15:00:00Z', 'Month end close'),
      row('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '2026-12-11T15:00:00Z'),
      row('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '2026-12-11T15:00:00Z'),
    ]);
    expect(links.map((l) => l.network)).toEqual(['youtube', 'linkedin']);
    const many = Array.from({ length: 14 }, (_, i) => row('linkedin', `https://x.test/${i}`, `2026-12-0${(i % 9) + 1}T10:00:00Z`));
    expect(commentLinks(many)).toHaveLength(COMMENT_LINKS_MAX);
  });

  it('the section says the engine never replies, and names each link', () => {
    const lines = commentSection(commentLinks([row('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '2026-12-11T15:00:00Z', null)]));
    expect(lines.join('\n')).toContain('Comments to read and answer yourself (the engine never replies): 1 from the last 7 days.');
    expect(lines).toContain('- YouTube, 2026-12-11, Video: https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(commentSection([])).toEqual([]);
  });

  it('no code path writes a comment: the digest only reads, and no brand engine module calls a comment endpoint', () => {
    const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const digest = strip(fs.readFileSync(path.join(__dirname, '..', 'commentDigest.ts'), 'utf8'));
    expect(digest).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(digest).not.toMatch(/\b(fetch|axios|https?\.request)\s*\(|method:\s*['"]POST/i);
    const dir = path.join(__dirname, '..');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));
    for (const f of files) {
      const src = strip(fs.readFileSync(path.join(dir, f), 'utf8'));
      expect([f, /commentThreads|socialActions\/[^'"`]*\/comments|\/comments\b['"`]/.test(src)]).toEqual([f, false]);
    }
  });
});
