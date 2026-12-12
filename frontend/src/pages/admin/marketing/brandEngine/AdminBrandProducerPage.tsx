import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as producer from '../../../../services/brandProducerApi';
import type { ProducerBrief, YoutubeChannel } from '../../../../services/brandProducerApi';
import { YoutubeChannelSetting, YoutubeHandoffPanel } from './YoutubeHandoffPanel';
import { errorClass, errorText, shiftWeek, statusOf } from './queueView';
import './brandEngine.css';

/**
 * Producer page (BE6.2, BCE-40) at /admin/marketing/brand-engine/producer?brand=<id>. A producer sees the brand's
 * released video briefs for this week and next, and attaches the finished master to one: an MP4 uploaded to the
 * brand library, or a share link. Nothing on this page approves, edits a script or publishes; the server refuses
 * those for producers anyway (403).
 */

type Load = 'loading' | 'ready' | 'no_program' | 'off' | 'not_producer' | 'error';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

function BriefCard({ brief, busy, error, ytError, onFile, onLink, onRecord }: {
  brief: ProducerBrief; busy: boolean; error: string | null; ytError: string | null;
  onFile: (b: ProducerBrief, f: File) => void; onLink: (b: ProducerBrief, url: string) => void; onRecord: (b: ProducerBrief, url: string) => void;
}) {
  const [url, setUrl] = useState('');
  const delivered = brief.status === 'delivered';
  const published = brief.status === 'published';
  return (
    <div className="card be-post mb-2" data-testid={`brief-${brief.id}`}>
      <div className="d-flex align-items-start gap-2 mb-1">
        <div className="fw-semibold">{brief.series_name}</div>
        <span className={`badge ms-auto be-pill ${published ? 'bg-dark' : delivered ? 'bg-success' : 'bg-primary'}`} data-testid="brief-status">
          {published ? 'On YouTube' : delivered ? 'Master delivered' : 'Ready to film'}
        </span>
      </div>
      <div className="small text-secondary mb-2">
        {day(brief.local_date)} · due {day(brief.due_date)} · {brief.host === 'avatar' ? 'AI avatar' : 'Ali on camera'} · {brief.aspect_ratio} · {brief.length_s_min} to {brief.length_s_max} s
      </div>
      <div className="small fw-semibold">Hook</div>
      <div className="be-body mb-2">{brief.hook}</div>
      <div className="small fw-semibold">{brief.script_kind === 'script' ? 'Script (approved, read it as written)' : 'Outline'}</div>
      <div className="be-body mb-2" data-testid="brief-script">{brief.script}</div>
      {brief.on_screen_text.length > 0 && (
        <>
          <div className="small fw-semibold">On-screen text</div>
          <ul className="small mb-2">{brief.on_screen_text.map((t) => <li key={t}>{t}</li>)}</ul>
        </>
      )}
      {brief.disclosure_line && <div className="small mb-2"><span className="fw-semibold">Disclosure (keep on screen): </span>{brief.disclosure_line}</div>}
      <div className="small mb-2"><span className="fw-semibold">Next step: </span>{brief.next_step}</div>
      {brief.source_links.length > 0 && (
        <div className="small mb-2">{brief.source_links.map((l) => <div key={l}><a href={l} target="_blank" rel="noopener noreferrer">{l}</a></div>)}</div>
      )}
      {!published && <div className="border-top pt-2">
        <div className="small fw-semibold mb-1">{delivered ? 'Replace the master (a re-cut)' : 'Attach the finished master'}</div>
        <label className="btn btn-outline-primary btn-sm be-tap w-100 mb-2">
          Upload MP4
          <input type="file" accept="video/mp4" hidden disabled={busy} data-testid="master-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(brief, f); e.target.value = ''; }} />
        </label>
        <div className="d-flex gap-2">
          <input className="form-control form-control-sm" placeholder="or paste a share link" value={url} aria-label="Share link to the master"
            onChange={(e) => setUrl(e.target.value)} data-testid="master-url" />
          <button type="button" className="btn btn-primary btn-sm be-tap text-nowrap flex-shrink-0" disabled={busy || !url.trim()} data-testid="master-link"
            onClick={() => onLink(brief, url.trim())}>Attach</button>
        </div>
        {busy && <div className="small text-secondary mt-1" role="status">Attaching…</div>}
        {error && <div className="small text-danger mt-1" role="alert" data-testid="brief-error">{error}</div>}
      </div>}
      <YoutubeHandoffPanel brief={brief} busy={busy} error={ytError} onRecord={onRecord} />
    </div>
  );
}

export default function AdminBrandProducerPage() {
  const [params, setParams] = useSearchParams();
  const brandId = params.get('brand');
  const weekParam = params.get('week') ?? undefined;
  const [brands, setBrands] = useState<Array<{ brand_id: string; name: string }> | null>(null);
  const [data, setData] = useState<{ week_start: string; briefs: ProducerBrief[] } | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [ytErrors, setYtErrors] = useState<Record<string, string>>({});
  const [channel, setChannel] = useState<YoutubeChannel | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [channelBusy, setChannelBusy] = useState(false);

  useEffect(() => { producer.listProducerBrands().then(setBrands).catch(() => setBrands([])); }, []);

  const refresh = useCallback(async () => {
    if (!brandId) return;
    try {
      setData(await producer.listProducerBriefs(brandId, weekParam));
      setLoad('ready');
    } catch (err) {
      if (statusOf(err) === 404) setLoad(errorClass(err) === 'NoProgram' ? 'no_program' : 'off');
      else if (statusOf(err) === 403) setLoad('not_producer');
      else setLoad('error');
    }
  }, [brandId, weekParam]);

  useEffect(() => { setLoad('loading'); setData(null); refresh(); }, [refresh]);
  useEffect(() => { if (brandId) producer.getYoutubeChannel(brandId).then(setChannel).catch(() => setChannel(null)); }, [brandId]);

  const saveChannel = async (url: string) => {
    if (!brandId) return;
    setChannelBusy(true); setChannelError(null);
    try { setChannel(await producer.setYoutubeChannel(brandId, url)); } catch (err) { setChannelError(errorText(err, 'The channel was not saved. Paste the channel address and try again.')); } finally { setChannelBusy(false); }
  };

  const onRecord = async (b: ProducerBrief, url: string) => {
    if (!brandId) return;
    setBusy(b.id); setYtErrors((e) => ({ ...e, [b.id]: '' })); setNote(null);
    try {
      const r = await producer.recordYoutubeUrl(brandId, b.id, url);
      setData((d) => (d ? { ...d, briefs: d.briefs.map((x) => (x.id === b.id ? { ...x, status: 'published', youtube_url: r.youtube_url } : x)) } : d));
      setNote(r.already ? 'That video was already recorded.' : `Recorded on YouTube: ${b.series_name}, ${day(b.local_date)}.`);
    } catch (err) {
      setYtErrors((e) => ({ ...e, [b.id]: errorText(err, 'The link was not recorded. Check it is the published video and try again.') }));
    } finally { setBusy(null); }
  };

  const attach = async (brief: ProducerBrief, run: () => Promise<producer.DeliverResult>, uploadFailed: string) => {
    if (!brandId) return;
    setBusy(brief.id);
    setErrors((e) => ({ ...e, [brief.id]: '' }));
    setNote(null);
    try {
      const r = await run();
      setData((d) => (d ? { ...d, briefs: d.briefs.map((b) => (b.id === r.brief.id ? r.brief : b)) } : d));
      const head = r.already ? 'That master was already attached.' : `Master attached to ${brief.series_name}, ${day(brief.local_date)}.`;
      const cross = producer.crossPostSentence(r.cross_post);
      setNote(cross ? `${head} ${cross}` : head);
    } catch (err) {
      const text = errorText(err, uploadFailed);
      setErrors((e) => ({ ...e, [brief.id]: text }));
      if (statusOf(err) === 404 || statusOf(err) === 409) await refresh();
    } finally {
      setBusy(null);
    }
  };

  const onFile = (b: ProducerBrief, f: File) => attach(b, () => producer.uploadMaster(brandId as string, b, f),
    'The upload did not go through. If your account cannot upload to this brand, paste a share link instead.');
  const onLink = (b: ProducerBrief, url: string) => attach(b, () => producer.deliverMaster(brandId as string, b.id, { url }),
    'That link was not attached. Check it is a full https link and try again.');

  if (!brandId) {
    return (
      <div className="be-page container-fluid px-2 px-sm-3 py-3" data-testid="producer-page">
        <h1 className="h4 mb-1">Video briefs</h1>
        <p className="text-secondary small">Choose the brand you produce videos for.</p>
        {brands === null && <div className="text-secondary small" role="status">Loading brands…</div>}
        {brands?.length === 0 && <p className="small" data-testid="producer-no-brands">You are not a producer on any brand yet. Ask Ali to add you.</p>}
        <div className="d-grid gap-2">
          {(brands ?? []).map((b) => (
            <button key={b.brand_id} type="button" className="btn btn-outline-primary text-start" onClick={() => setParams({ brand: b.brand_id })}>{b.name}</button>
          ))}
        </div>
      </div>
    );
  }

  const name = brands?.find((b) => b.brand_id === brandId)?.name ?? 'Brand';
  const week = data?.week_start;
  return (
    <div className="be-page container-fluid px-2 px-sm-3 py-3" data-testid="producer-page">
      <h1 className="h4 mb-1">Video briefs: {name}</h1>
      <p className="text-secondary small mb-2">Film from the brief, then attach the finished master. Approving and posting stay with Ali.</p>
      {week && (
        <div className="d-flex align-items-center gap-2 mb-2">
          <button type="button" className="btn btn-outline-secondary btn-sm be-tap" onClick={() => setParams({ brand: brandId, week: shiftWeek(week, -1) })}>Previous</button>
          <div className="small fw-semibold">From {day(week)}, two weeks</div>
          <button type="button" className="btn btn-outline-secondary btn-sm be-tap ms-auto" onClick={() => setParams({ brand: brandId, week: shiftWeek(week, 1) })}>Next</button>
        </div>
      )}
      {load === 'loading' && <div className="text-secondary small" role="status">Loading briefs…</div>}
      {load === 'not_producer' && <div className="alert alert-warning small" data-testid="producer-denied">You are not a producer on this brand. Ask Ali to add you.</div>}
      {load === 'no_program' && <div className="alert alert-secondary small">This brand has no content program.</div>}
      {load === 'off' && <div className="alert alert-secondary small">The brand engine is switched off on this server.</div>}
      {load === 'error' && <div className="alert alert-danger small">Could not load the briefs. <button type="button" className="btn btn-link btn-sm p-0" onClick={refresh}>Try again</button></div>}
      {note && <div className="alert alert-success small py-2" role="status" data-testid="producer-note">{note}</div>}
      {load === 'ready' && <YoutubeChannelSetting channel={channel} busy={channelBusy} error={channelError} onSave={saveChannel} />}
      {load === 'ready' && data && data.briefs.length === 0 && (
        <p className="small text-secondary" data-testid="producer-empty">No briefs are ready to film for these two weeks. Briefs appear once Ali approves their scripts.</p>
      )}
      {load === 'ready' && data?.briefs.map((b) => (
        <BriefCard key={b.id} brief={b} busy={busy === b.id} error={errors[b.id] || null} ytError={ytErrors[b.id] || null} onFile={onFile} onLink={onLink} onRecord={onRecord} />
      ))}
    </div>
  );
}
