import React, { useState } from 'react';
import { checkPostCopy, type CopyCheckResult, type CopyPlatform } from '../../../../services/weeklyLiveCopyApi';

/**
 * Check the words before they post (WL9.1). Paste a Short's title, description and tags; every problem
 * comes back at once with the exact words to fix. Nothing is saved.
 */
const PLATFORMS: { value: CopyPlatform; label: string }[] = [
  { value: 'youtube', label: 'YouTube' }, { value: 'tiktok', label: 'TikTok' }, { value: 'instagram', label: 'Instagram' }, { value: 'linkedin', label: 'LinkedIn' },
];
const FIELD_LABEL = { title: 'Title', description: 'Description', tags: 'Tags' } as const;

export default function CopyCheckPanel(): React.ReactElement {
  const [platform, setPlatform] = useState<CopyPlatform>('youtube');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CopyCheckResult | null>(null);
  const ready = (title.trim() || description.trim() || tags.trim()) && !busy;

  const run = async () => {
    setBusy(true); setError(null);
    try {
      setResult(await checkPostCopy({
        platform,
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      }));
    } catch (e) {
      setResult(null);
      setError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'The copy check could not run. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <section className="cls-card" aria-labelledby="copy-title" data-testid="copy-panel">
      <h2 className="cls-card-title" id="copy-title">Check post copy</h2>
      <p className="cls-hint">Paste what will be posted. It is checked against our content rules (no zero-price wording, no partnership wording, no dashes) and the platform's limits. Nothing is saved.</p>
      <div className="cls-field">
        <label className="cls-label" htmlFor="copy-platform">Platform</label>
        <select id="copy-platform" className="cls-input" value={platform} onChange={(e) => { setPlatform(e.target.value as CopyPlatform); setResult(null); }} data-testid="copy-platform">
          {PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </div>
      {platform === 'youtube' && (
        <div className="cls-field">
          <label className="cls-label" htmlFor="copy-title-input">Title</label>
          <input id="copy-title-input" className="cls-input" maxLength={1000} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="copy-title" />
        </div>
      )}
      <div className="cls-field">
        <label className="cls-label" htmlFor="copy-description">{platform === 'youtube' ? 'Description' : 'Caption'}</label>
        <textarea id="copy-description" className="cls-input" rows={4} maxLength={20000} value={description} onChange={(e) => setDescription(e.target.value)} data-testid="copy-description" />
      </div>
      <div className="cls-field">
        <label className="cls-label" htmlFor="copy-tags">{platform === 'youtube' ? 'Tags' : 'Hashtags'}</label>
        <input id="copy-tags" className="cls-input" value={tags} onChange={(e) => setTags(e.target.value)} aria-describedby="copy-tags-hint" data-testid="copy-tags" />
        <p className="cls-hint" id="copy-tags-hint">Separate with commas.</p>
      </div>
      <button type="button" className="cls-btn cls-btn-primary" disabled={!ready} onClick={run} data-testid="copy-run">{busy ? 'Checking' : 'Check the copy'}</button>
      {error && <p className="cls-note cls-note-error" role="alert" data-testid="copy-error">{error}</p>}
      {result && (
        <div role="status" aria-live="polite" data-testid="copy-result">
          {result.ok
            ? <p className="cls-note" data-testid="copy-verdict"><strong>Ready to post.</strong> No problems found.</p>
            : (
              <>
                <p className="cls-note cls-note-warn" data-testid="copy-verdict"><strong>Fix {result.problems.length === 1 ? '1 problem' : `${result.problems.length} problems`} before posting.</strong></p>
                <ul className="clp-list" data-testid="copy-problems">
                  {result.problems.map((p, i) => (
                    <li key={`${p.field}-${p.rule}-${i}`} className="clp-copy-problem">
                      <strong>{FIELD_LABEL[p.field]}:</strong> {p.message} <span className="cls-hint">Found: "{p.match}"</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
        </div>
      )}
    </section>
  );
}
