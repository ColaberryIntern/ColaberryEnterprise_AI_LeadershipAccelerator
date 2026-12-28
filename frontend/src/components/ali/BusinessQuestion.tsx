import React, { useState } from 'react';
import { MAX_ANSWER_CHARS, type CardContent } from '../../services/aliCardApi';
import { useTap } from './cardTaps';

/**
 * SC4.1: the question box on Ali's card. Typed, or spoken through the phone keyboard's own dictation: the mic button
 * only explains how and moves focus to the box. This page never records audio and never asks for the microphone
 * (no public audio upload in this build), so nothing listens unless the visitor starts their keyboard's dictation.
 * The examples row fills the box with an industry's sample sentence; the visitor still taps the button.
 */
export const MIC_HINT = "Tap the microphone on your phone's keyboard and talk. Nothing is recorded on this page.";

interface Props {
  question: CardContent['question'];
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  askRef: React.RefObject<HTMLTextAreaElement>;
}

export default function BusinessQuestion({ question, value, onChange, onSubmit, askRef }: Props): React.ReactElement {
  const tap = useTap();
  const [hint, setHint] = useState(false);
  /** An older backend (mid-deploy) sends no samples: the row hides instead of breaking the card. */
  const samples = question.samples ?? [];
  const focusBox = (): void => { askRef.current?.focus(); };
  return (
    <form className="ac-ask" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(); else focusBox(); }}>
      <h2>{question.title}</h2>
      <p>{question.sub}</p>
      <div className="ac-askbox">
        <textarea ref={askRef} aria-label="Describe your business" placeholder={question.placeholder} value={value}
          onChange={(e) => onChange(e.target.value)} maxLength={MAX_ANSWER_CHARS} aria-describedby={hint ? 'ac-mic-hint' : undefined} />
        <button type="button" className="ac-mic" aria-label="Speak instead of typing" aria-expanded={hint}
          onClick={() => { setHint(true); focusBox(); }}>
          <i className="ri-mic-line" aria-hidden="true" />
        </button>
      </div>
      {hint && <p className="ac-hint" id="ac-mic-hint" role="status">{MIC_HINT}</p>}
      {samples.length > 0 && (
        <div className="ac-chips ac-samples">
          <span>{question.samples_label}</span>
          {samples.map((s, i) => (
            <button key={s.label} type="button" className="ac-chip" onClick={() => { tap('sample_chip', `sample-${i + 1}`); onChange(s.text); focusBox(); }}>{s.label}</button>
          ))}
        </div>
      )}
      <button type="submit" className="ac-primary">{question.button}</button>
    </form>
  );
}
