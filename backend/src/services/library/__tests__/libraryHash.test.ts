import { buildEnvelope, sha256Hex } from '../libraryHash';
import type { ShareInput } from '../libraryTypes';

// LB2.1 (C9): one envelope, built the same way everywhere, so its sha256 covers everything a reviewer reads.
const base: ShareInput = { type: 'prompt', name: 'Weekly', fields: { promptText: 'Do it.', description: 'Desc' }, files: [{ path: 'b.md', text: 'B' }, { path: 'a.md', text: 'A' }] };

describe('libraryHash: the share envelope', () => {
  test('fixed key order, fields sorted by name and files sorted by path', () => {
    expect(buildEnvelope(base)).toBe('{"v":1,"type":"prompt","name":"Weekly","fields":{"description":"Desc","promptText":"Do it."},"files":[{"path":"a.md","text":"A"},{"path":"b.md","text":"B"}]}');
  });

  test('the same share in any input order gives the same bytes and the same hash', () => {
    const shuffled: ShareInput = { files: [...base.files].reverse(), fields: { description: 'Desc', promptText: 'Do it.' }, name: 'Weekly', type: 'prompt' } as ShareInput;
    expect(buildEnvelope(shuffled)).toBe(buildEnvelope(base));
    expect(sha256Hex(buildEnvelope(shuffled))).toBe(sha256Hex(buildEnvelope(base)));
  });

  test('CRLF and CR become LF in the name, every field and every file, so Windows and Mac copies hash the same', () => {
    const crlf: ShareInput = { ...base, name: 'Weekly', fields: { promptText: 'Do\r\nit.', description: 'Desc\r' }, files: [{ path: 'a.md', text: 'A\r\nB' }] };
    const lf: ShareInput = { ...base, fields: { promptText: 'Do\nit.', description: 'Desc\n' }, files: [{ path: 'a.md', text: 'A\nB' }] };
    expect(buildEnvelope(crlf)).toBe(buildEnvelope(lf));
  });

  test('paths sort by character code, never by language rules', () => {
    const s: ShareInput = { ...base, files: [{ path: 'b.md', text: '' }, { path: 'B.md', text: '' }, { path: 'a.md', text: '' }, { path: 'Ä.md', text: '' }] };
    expect(JSON.parse(buildEnvelope(s)).files.map((f: { path: string }) => f.path)).toEqual(['B.md', 'a.md', 'b.md', 'Ä.md']);
  });

  test('any change to any field, file or the name changes the hash', () => {
    const h = sha256Hex(buildEnvelope(base));
    for (const changed of [{ ...base, name: 'Weekly!' }, { ...base, fields: { ...base.fields, description: 'Desc.' } }, { ...base, files: [{ path: 'a.md', text: 'A ' }, base.files[0]] },
      { ...base, type: 'skill' as const }, { ...base, files: base.files.slice(1) }]) expect(sha256Hex(buildEnvelope(changed))).not.toBe(h);
  });

  test('sha256Hex is lower-case hex of the UTF-8 bytes', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    // "é" is two bytes in UTF-8 (C3 A9); the database hashes convert_to(envelope, 'UTF8'), so both sides must use them.
    const crypto = require('crypto') as typeof import('crypto');
    expect(sha256Hex('é')).toBe(crypto.createHash('sha256').update(Buffer.from([0xc3, 0xa9])).digest('hex'));
  });
});
