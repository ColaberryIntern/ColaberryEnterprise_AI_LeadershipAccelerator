const instrumented: Array<{ opts: unknown; create: jest.Mock }> = [];
let reply: unknown = { choices: [{ message: { content: '{"ok":true}' } }] };
jest.mock('../../openaiInstrumented', () => ({
  getInstrumentedOpenAI: (opts: unknown) => {
    const create = jest.fn(async () => reply);
    instrumented.push({ opts, create });
    return { chat: { completions: { create } } };
  },
}));

import { DEFAULT_TEXT_MODEL, DEFAULT_VISION_MODEL, jsonCall, textCall, textModel, visionModel } from '../connectModelClient';
import { defaultContactDeps } from '../voiceContact';
import { defaultResearchDeps } from '../contactResearch';
import { defaultDeps as defaultExpressDeps } from '../expressAnalyzer';
import { defaultCardDeps } from '../cardExtractor';

const TAG = { workflow_id: 'synapse_connect_test', prompt_version: 'synapse-test-v1' };

beforeEach(() => {
  instrumented.length = 0;
  reply = { choices: [{ message: { content: '{"ok":true}' } }] };
});

describe('the models', () => {
  it('text calls use the repo default AI_MODEL, else gpt-4o-mini', () => {
    expect(textModel('gpt-4o')).toBe('gpt-4o');
    expect(textModel(undefined)).toBe(DEFAULT_TEXT_MODEL);
    expect(textModel('')).toBe(DEFAULT_TEXT_MODEL);
    expect(DEFAULT_TEXT_MODEL).toBe('gpt-4o-mini');
  });

  it('the card photo uses SYNAPSE_CONNECT_VISION_MODEL, else gpt-4o', () => {
    expect(visionModel('gpt-4.1')).toBe('gpt-4.1');
    expect(visionModel(undefined)).toBe(DEFAULT_VISION_MODEL);
    expect(DEFAULT_VISION_MODEL).toBe('gpt-4o');
  });

  describe('every text caller follows AI_MODEL, and no caller reads a Synapse-only text model', () => {
    const saved = { ai: process.env.AI_MODEL, text: process.env.SYNAPSE_CONNECT_TEXT_MODEL, vision: process.env.SYNAPSE_CONNECT_VISION_MODEL };
    afterEach(() => {
      for (const [k, v] of [['AI_MODEL', saved.ai], ['SYNAPSE_CONNECT_TEXT_MODEL', saved.text], ['SYNAPSE_CONNECT_VISION_MODEL', saved.vision]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    });

    it('with AI_MODEL=gpt-4o: voice contact, research and express all use gpt-4o', () => {
      process.env.AI_MODEL = 'gpt-4o';
      process.env.SYNAPSE_CONNECT_TEXT_MODEL = 'some-other-model';
      expect(defaultContactDeps().model).toBe('gpt-4o');
      expect(defaultResearchDeps().model).toBe('gpt-4o');
      expect(defaultExpressDeps().model).toBe('gpt-4o');
    });

    it('with AI_MODEL unset: all three use gpt-4o-mini; the card photo stays on the vision model', () => {
      delete process.env.AI_MODEL;
      delete process.env.SYNAPSE_CONNECT_VISION_MODEL;
      expect(defaultContactDeps().model).toBe('gpt-4o-mini');
      expect(defaultResearchDeps().model).toBe('gpt-4o-mini');
      expect(defaultExpressDeps().model).toBe('gpt-4o-mini');
      expect(defaultCardDeps().model).toBe('gpt-4o');
    });
  });
});

describe('jsonCall', () => {
  it('tags the instrumented client, asks for JSON at temperature 0, passes the timeout and signal, and never retries', async () => {
    const call = jsonCall(TAG, 4321);
    expect(instrumented).toHaveLength(1);
    expect(instrumented[0].opts).toEqual(TAG);
    const signal = new AbortController().signal;
    const messages = [{ role: 'system' as const, content: 'S' }];
    expect(await call({ model: 'm', maxTokens: 77, messages }, signal)).toBe('{"ok":true}');
    const [body, opts] = instrumented[0].create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(body).toEqual({ model: 'm', max_tokens: 77, temperature: 0, response_format: { type: 'json_object' }, messages });
    expect(opts).toEqual({ signal, timeout: 4321, maxRetries: 0 });
  });

  it('a caller may name a temperature; naming none keeps the default 0', async () => {
    const call = jsonCall(TAG, 1000);
    const signal = new AbortController().signal;
    await call({ model: 'm', maxTokens: 1, messages: [], temperature: 0.7 }, signal);
    await call({ model: 'm', maxTokens: 1, messages: [] }, signal);
    const temps = instrumented[0].create.mock.calls.map((c) => (c as unknown as [{ temperature: number }])[0].temperature);
    expect(temps).toEqual([0.7, 0]);
  });

  it('returns null when the model sent no choice or no content', async () => {
    const call = jsonCall(TAG, 1000);
    reply = { choices: [] };
    expect(await call({ model: 'm', maxTokens: 1, messages: [] }, new AbortController().signal)).toBeNull();
    reply = { choices: [{ message: { content: null } }] };
    expect(await call({ model: 'm', maxTokens: 1, messages: [] }, new AbortController().signal)).toBeNull();
  });

  it('a failed call throws to the caller (each caller has its own fallback); it is not retried', async () => {
    const call = jsonCall(TAG, 1000);
    instrumented[0].create.mockRejectedValueOnce(Object.assign(new Error('rate limited'), { status: 429 }));
    await expect(call({ model: 'm', maxTokens: 1, messages: [] }, new AbortController().signal)).rejects.toThrow('rate limited');
    expect(instrumented[0].create).toHaveBeenCalledTimes(1);
  });

  it('builds one client per wiring, so repeated calls reuse it', async () => {
    const call = jsonCall(TAG, 1000);
    await call({ model: 'm', maxTokens: 1, messages: [] }, new AbortController().signal);
    await call({ model: 'm', maxTokens: 1, messages: [] }, new AbortController().signal);
    expect(instrumented).toHaveLength(1);
    expect(instrumented[0].create).toHaveBeenCalledTimes(2);
  });
});

describe('textCall', () => {
  it('sends exactly one system and one user message', async () => {
    const call = textCall(TAG, 2500);
    await call({ model: 'gpt-4o-mini', system: 'SYS', user: 'USER', maxTokens: 300 }, new AbortController().signal);
    const [body, opts] = instrumented[0].create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(body.messages).toEqual([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'USER' }]);
    expect(body).toMatchObject({ model: 'gpt-4o-mini', max_tokens: 300 });
    expect(opts).toMatchObject({ timeout: 2500, maxRetries: 0 });
  });
});
