import api from '../../utils/api';
import { captureVoice } from '../brandIdeasApi';
import { importFile } from '../brandResultsApi';
import { uploadLibraryFile } from '../libraryApi';

/**
 * A file must leave the browser as a file. The shared client defaults to application/json, and axios then turns a form into
 * JSON, so the server gets no file. Mocked services cannot see that: this runs the real client up to the network.
 */
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const file = new File(['bytes'], 'a.bin');
let sent: { url?: string; data: unknown } | null;
const before = api.defaults.adapter;

beforeEach(() => {
  sent = null;
  api.defaults.adapter = async (config) => { sent = { url: config.url, data: config.data }; return { data: {}, status: 200, statusText: 'OK', headers: {}, config }; };
});
afterAll(() => { api.defaults.adapter = before; });

it.each<[string, string, () => Promise<unknown>]>([
  ['LinkedIn export', 'file', () => importFile(BRAND, file, { 'urn:li:activity:1': 'p1' })],
  ['voice note', 'audio', () => captureVoice(BRAND, file, 'note.webm', 'c1')],
  ['library file', 'file', () => uploadLibraryFile({ brandId: BRAND, file, altText: 'A clip' })],
])('%s is sent as a form with the file in it', async (_name, field, send) => {
  await send();
  expect(sent?.data).toBeInstanceOf(FormData);
  expect((sent!.data as FormData).get(field)).toBeInstanceOf(File);
});
