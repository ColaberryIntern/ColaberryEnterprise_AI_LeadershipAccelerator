import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ContentProgramPanel from '../ContentProgramPanel';
import * as apiModule from '../../../../services/brandContentApi';

/** BE1.4: the Content program tab. Voice read-only, load errors visible, empty numbers never sent as 0. */

jest.mock('../../../../services/brandContentApi', () => {
  const actual = jest.requireActual('../../../../services/brandContentApi');
  return { ...actual, getProgram: jest.fn(), getProgramHistory: jest.fn(), saveProgram: jest.fn(), getLinkedInStatus: jest.fn() };
});

const api = apiModule as jest.Mocked<typeof apiModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';

const program = (): apiModule.Program => ({
  id: 'p1', brand_id: BRAND, updated_at: '2026-12-11T00:00:00.000Z',
  fields: {
    voice: { summary: 'A builder showing his work.', positioning: { one_line: 'I redesign how work gets done.', method_name: 'Human / Agent Split' }, do: ['One idea per post'], do_not: ['No hype words'] },
    pillars: [{ key: 'build', label: 'Build in public', min_per_week: 2, max_per_week: 5 }],
    slot_grid: { slot_times_local: { am: '07:30', pm: '12:15' }, slots: [] },
    ctas: {},
    approver_admin_id: null,
    autonomy_level: 2,
    link_placement: 'end_of_post',
    digest_time_local: '18:00',
    daily_ai_cap_usd: 5,
  },
});

let host: HTMLDivElement;
let root: Root;

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const byTestId = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function mount() {
  await act(async () => { root.render(<ContentProgramPanel brandId={BRAND} />); });
  await flush();
}

beforeEach(() => {
  jest.resetAllMocks();
  api.getProgramHistory.mockResolvedValue([]);
  api.getLinkedInStatus.mockResolvedValue({ account: null, bound: false, choices: [], verdict: { kind: 'no_account' }, line: 'No LinkedIn account is connected to this brand.' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('ContentProgramPanel (BE1.4)', () => {
  it('shows the voice read-only: summary, do and do not, with no input for it', async () => {
    api.getProgram.mockResolvedValue(program());
    await mount();
    const voice = byTestId('program-voice')!;
    expect(voice.textContent).toContain('A builder showing his work.');
    expect(voice.textContent).toContain('One idea per post');
    expect(voice.textContent).toContain('No hype words');
    expect(voice.textContent).toContain('I redesign how work gets done.');
    expect(voice.querySelector('input, textarea, select')).toBeNull();
  });

  it('a load failure is shown, not hidden behind "no content program", and Try again reloads', async () => {
    api.getProgram.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(program());
    await mount();
    expect(byTestId('program-load-error')?.textContent).toContain('Could not load the content program');
    expect(byTestId('program-empty')).toBeNull();
    const retry = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again')!;
    await act(async () => { retry.click(); });
    await flush();
    expect(byTestId('content-program')).not.toBeNull();
    expect(byTestId('program-load-error')).toBeNull();
  });

  it('a brand with no program says so', async () => {
    api.getProgram.mockResolvedValue(null);
    await mount();
    expect(byTestId('program-empty')).not.toBeNull();
  });

  it('an emptied number box is refused, never sent as 0', async () => {
    api.getProgram.mockResolvedValue(program());
    await mount();
    const cap = host.querySelector('#cp-cap') as HTMLInputElement;
    typeInto(cap, '');
    expect(cap.value).toBe('');
    await act(async () => { byTestId('program-save')!.click(); });
    expect(host.querySelector('[data-testid="program-status"]')?.textContent).toBe('Fill in every number before saving: Daily AI cap.');
    expect(api.saveProgram).not.toHaveBeenCalled();
  });

  it('an emptied pillar box is refused and names the pillar', async () => {
    api.getProgram.mockResolvedValue(program());
    await mount();
    typeInto(host.querySelector('[aria-label="Build in public max_per_week"]') as HTMLInputElement, '');
    await act(async () => { byTestId('program-save')!.click(); });
    expect(host.querySelector('[data-testid="program-status"]')?.textContent).toBe('Fill in every number before saving: Build in public.');
    expect(api.saveProgram).not.toHaveBeenCalled();
  });

  it('a real change is sent and only the changed field goes over the wire', async () => {
    api.getProgram.mockResolvedValue(program());
    api.saveProgram.mockResolvedValue({ program: program(), changed: ['daily_ai_cap_usd'] });
    await mount();
    typeInto(host.querySelector('#cp-cap') as HTMLInputElement, '7.5');
    await act(async () => { byTestId('program-save')!.click(); });
    await flush();
    expect(api.saveProgram).toHaveBeenCalledWith(BRAND, { daily_ai_cap_usd: 7.5 });
  });

  it('BE6.2: the producer list keeps what is typed (commas and spaces) and sends the parsed ids alone', async () => {
    api.getProgram.mockResolvedValue({ ...program(), fields: { ...program().fields, producer_admin_ids: [] } });
    api.saveProgram.mockResolvedValue({ program: program(), changed: ['producer_admin_ids'] });
    await mount();
    const box = byTestId('cp-producers') as HTMLInputElement;
    typeInto(box, 'p-1, ');
    expect(box.value).toBe('p-1, ');
    typeInto(box, 'p-1, p-2');
    await act(async () => { byTestId('program-save')!.click(); });
    await flush();
    expect(api.saveProgram).toHaveBeenCalledWith(BRAND, { producer_admin_ids: ['p-1', 'p-2'] });
  });
});
