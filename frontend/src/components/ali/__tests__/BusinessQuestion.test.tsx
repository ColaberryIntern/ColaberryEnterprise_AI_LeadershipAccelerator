/** SC4.1: the question box. No audio unless the visitor starts their own keyboard's dictation. */
import React, { createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import BusinessQuestion, { MIC_HINT } from '../BusinessQuestion';
import { MAX_ANSWER_CHARS, type CardContent } from '../../../services/aliCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Q: CardContent['question'] = {
  title: 'What could AI do for your business?', sub: "Tell me what you do. I'll show you what's possible.", placeholder: 'p',
  samples_label: 'Or try one:', button: 'Show my opportunities',
  samples: [{ label: 'Construction', text: 'We build houses.' }, { label: 'Logistics', text: 'We run 50 trucks.' }],
};

let container: HTMLDivElement;
let root: Root | null = null;
const onChange = jest.fn();
const onSubmit = jest.fn();
const getUserMedia = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(value = '', question: CardContent['question'] = Q): Promise<React.RefObject<HTMLTextAreaElement>> {
  const ref = createRef<HTMLTextAreaElement>();
  await act(async () => {
    root = root ?? createRoot(container);
    root.render(<BusinessQuestion question={question} value={value} onChange={onChange} onSubmit={onSubmit} askRef={ref} />);
  });
  return ref;
}
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };
const submit = async () => { await act(async () => { container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

describe('BusinessQuestion', () => {
  it('shows the title, sub, box, mic, examples row and button; the box allows the server\'s full length', async () => {
    await render();
    expect(container.querySelector('h2')?.textContent).toBe(Q.title);
    expect(container.querySelector('textarea')?.maxLength).toBe(MAX_ANSWER_CHARS);
    expect(container.querySelector('button[aria-label="Speak instead of typing"]')).not.toBeNull();
    expect(Array.from(container.querySelectorAll('.ac-samples .ac-chip')).map((b) => b.textContent)).toEqual(['Construction', 'Logistics']);
    expect(container.querySelector('.ac-samples span')?.textContent).toBe('Or try one:');
    expect(container.querySelector('button[type="submit"]')?.textContent).toBe('Show my opportunities');
  });

  it('the mic explains keyboard dictation and focuses the box; it never asks for the microphone', async () => {
    const ref = await render();
    expect(container.querySelector('.ac-hint')).toBeNull();
    await click(container.querySelector('.ac-mic'));
    expect(container.querySelector('.ac-hint')?.textContent).toBe(MIC_HINT);
    expect(container.querySelector('textarea')?.getAttribute('aria-describedby')).toBe('ac-mic-hint');
    expect(document.activeElement).toBe(ref.current);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('an example fills the box with its sentence and does not submit', async () => {
    await render();
    await click(container.querySelectorAll('.ac-samples .ac-chip')[1]);
    expect(onChange).toHaveBeenCalledWith('We run 50 trucks.');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits words; an empty or blank box focuses the box instead', async () => {
    const ref = await render('   ');
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(ref.current);
    await render('We build houses.');
    await submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('no examples (an older backend) hides the row and keeps the box working', async () => {
    const { samples: _omit, ...old } = Q;
    await render('x', old as CardContent['question']);
    expect(container.querySelector('.ac-samples')).toBeNull();
    await submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
