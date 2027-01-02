import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';

let mockState: Record<string, unknown> = {};
jest.mock('../useTryRecorder', () => ({ useTryRecorder: () => mockState }));
jest.mock('../careerPrepApi', () => ({ saveAnswerApi: jest.fn(), deleteAnswerApi: jest.fn() }));

/* eslint-disable import/first */
import { TryRecorder } from '../TryRecorder';
/* eslint-enable import/first */

const idle = { phase: 'ready', attempt: null, problem: null, stream: null, recordingSince: null, scoredIn: null, previewing: false, starting: false, cameraOn: jest.fn(), cameraOff: jest.fn(), record: jest.fn(), stop: jest.fn(), resend: jest.fn(), reset: jest.fn() };
const done = (id: string) => ({ ...idle, phase: 'done', scoredIn: 4, attempt: { id, status: 'done', errorClass: null, result: { seconds: 40, scores: [], notes: [] } } });

let root: Root; let host: HTMLDivElement;
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('TryRecorder onScored (JS R1)', () => {
  it('fires once per scored attempt: not while recording, not on a re-render, again for a new attempt', () => {
    const onScored = jest.fn();
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    const render = () => act(() => { root.render(<TryRecorder sessionId="s1" segmentIndex={2} prompt="Q?" onScored={onScored} />); });
    mockState = idle; render();
    expect(onScored).not.toHaveBeenCalled();
    mockState = done('a1'); render(); render();
    expect(onScored).toHaveBeenCalledTimes(1);
    mockState = done('a2'); render();
    expect(onScored).toHaveBeenCalledTimes(2);
  });
});
