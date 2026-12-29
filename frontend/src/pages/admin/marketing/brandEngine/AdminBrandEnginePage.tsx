import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listBrands, type Brand } from '../../../../services/adminBrandApi';
import * as queue from '../../../../services/brandEngineApi';
import type { QueueSlot, QueueWeek } from '../../../../services/brandEngineApi';
import QueuePostCard, { type QueueAction } from './QueuePostCard';
import WeekGrid from './WeekGrid';
import IdeasPanel from './IdeasPanel';
import VideosPanel from './VideosPanel';
import ResultsPanel from './ResultsPanel';
import ProfileLinkCard from './ProfileLinkCard';
import { errorClass, errorText, shiftWeek, statusOf } from './queueView';
import { useOptionalMarketingBrand } from '../MarketingBrandContext';
import { ALL_BRANDS } from '../brandScope';
import './brandEngine.css';

/**
 * Brand engine (BE2.2, BCE-19; Ideas tab BE3.1; Videos tab BE5.1; Results tab BE7.3, opened by the Monday email with &tab=results): the phone-first approval page at /admin/marketing/brand-engine?brand=<id>.
 * Today = today's slots as full cards; This week = the Monday-to-Sunday grid, a tapped slot opens as a
 * card. Every action goes through the BE2.1 queue routes with the revision on screen, and the slot the
 * server answers with replaces the one shown. Nothing here decides anything the server does not.
 */

const TABS = ['today', 'week', 'ideas', 'videos', 'results'] as const;
type Tab = typeof TABS[number];
const TAB_NAMES: Record<Exclude<Tab, 'today'>, string> = { week: 'This week', ideas: 'Ideas', videos: 'Videos', results: 'Results' };

type Load = 'loading' | 'ready' | 'no_program' | 'off' | 'not_approver' | 'error';

/** The answer's slot, keeping the media already shown (action answers do not repeat it). */
function merge(old: QueueSlot, next: QueueSlot): QueueSlot {
  if (next.item && old.item && next.item.id === old.item.id && !next.item.media) return { ...next, item: { ...next.item, media: old.item.media } };
  return next;
}

// runAction, BrandPicker, LoadNotice and TabBar are split out of AdminBrandEnginePage to keep it under the 100-line ceiling.

/** One queue action against the server; `back` = the post went back for approval. */
async function runAction(brandId: string, slot: QueueSlot, action: QueueAction, revision: number): Promise<{ next: QueueSlot; back: boolean }> {
  if (action.kind === 'approve') return { next: (await (action.allowLink ? queue.approve(brandId, slot.id, revision, true) : queue.approve(brandId, slot.id, revision))).slot, back: false };
  if (action.kind === 'edit') { const r = await queue.edit(brandId, slot.id, revision, action.body); return { next: r.slot, back: r.invalidated }; }
  if (action.kind === 'move') return { next: (await queue.reschedule(brandId, slot.id, revision, action.scheduledFor)).slot, back: slot.state === 'scheduled' || slot.state === 'approved' };
  return { next: (await queue.skip(brandId, slot.id)).slot, back: false };
}

function BrandPicker({ brands, onPick }: { brands: Brand[] | null; onPick: (id: string) => void }): React.ReactElement {
  return (
    <div className="be-page container-fluid px-2 px-sm-3 py-3" data-testid="brand-engine-page">
      <h1 className="h4 mb-1">Brand engine</h1>
      <p className="text-secondary small">Choose the brand whose posts you approve.</p>
      {brands === null && <div className="text-secondary small" role="status">Loading brands…</div>}
      <div className="d-grid gap-2">
        {(brands ?? []).map((b) => (
          <button key={b.id} type="button" className="btn btn-outline-primary text-start" onClick={() => onPick(b.id)}>{b.name}</button>
        ))}
      </div>
    </div>
  );
}

function LoadNotice({ load, onRetry }: { load: Load; onRetry: () => void }): React.ReactElement | null {
  if (load === 'loading') return <div className="text-secondary small" role="status">Loading the week…</div>;
  if (load === 'no_program') return <div className="alert alert-secondary small" role="status" data-testid="brand-engine-empty">This brand has no content program, so it has no posts to approve.</div>;
  if (load === 'off') return <div className="alert alert-secondary small" role="status" data-testid="brand-engine-off">The brand engine is not switched on yet on this site.</div>;
  if (load === 'not_approver') return <div className="alert alert-secondary small" role="status" data-testid="brand-engine-not-approver">Only this brand's approver can review its posts.</div>;
  if (load === 'error') {
    return (
      <div className="alert alert-danger small d-flex align-items-center gap-2" role="alert" data-testid="brand-engine-error">
        <span>Could not load the week.</span>
        <button type="button" className="btn btn-sm btn-outline-dark ms-auto be-tap" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return null;
}

function TabBar({ tab, todayCount, onTab }: { tab: Tab; todayCount: number; onTab: (t: Tab) => void }): React.ReactElement {
  return (
    <ul className="nav nav-tabs be-tabs mb-3" role="tablist">
      {TABS.map((t) => (
        <li className="nav-item flex-fill text-center" role="presentation" key={t}>
          <button type="button" role="tab" aria-selected={tab === t} className={`nav-link w-100${tab === t ? ' active' : ''}`} data-tab={t} onClick={() => onTab(t)}>
            {t === 'today' ? `Today (${todayCount})` : TAB_NAMES[t]}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface WeekPanelProps {
  brandId: string; data: QueueWeek; sentBack: Set<string>; selected: string | null;
  onSelect: (id: string) => void; card: (s: QueueSlot) => React.ReactElement; onWeek: (weekStart: string) => void;
}

function WeekPanel({ brandId, data, sentBack, selected, onSelect, card, onWeek }: WeekPanelProps): React.ReactElement {
  const selectedSlot = data.week.find((s) => s.id === selected) ?? null;
  return (
    <section role="tabpanel" data-testid="week-panel">
      <div className="d-flex justify-content-between align-items-center mb-2 gap-2">
        <button type="button" className="btn btn-outline-secondary be-tap" onClick={() => onWeek(shiftWeek(data.week_start, -1))}>‹ Previous</button>
        <span className="small fw-semibold">Week of {data.week_start}</span>
        <button type="button" className="btn btn-outline-secondary be-tap" onClick={() => onWeek(shiftWeek(data.week_start, 1))}>Next ›</button>
      </div>
      <WeekGrid weekStart={data.week_start} today={data.today} slots={data.week} sentBack={sentBack} selected={selected} onSelect={onSelect} />
      {selectedSlot && <div className="mt-3">{card(selectedSlot)}</div>}
      <ProfileLinkCard brandId={brandId} />
    </section>
  );
}

/** Our router answers a brand without a program with NoProgram; any other 404 means the routes are not mounted,
 * i.e. the engine is switched off on this server. Only the brand's approver works its queue (403, BE2.6). */
function loadStateFor(err: unknown): Load {
  if (statusOf(err) === 404) return errorClass(err) === 'NoProgram' ? 'no_program' : 'off';
  return statusOf(err) === 403 ? 'not_approver' : 'error';
}

/** The "sent back for approval" marks after an action: added when the post went back, cleared by approve or skip. */
function nextSentBack(s: Set<string>, slotId: string, back: boolean, kind: QueueAction['kind']): Set<string> {
  const n = new Set(s);
  if (back) n.add(slotId); else if (kind === 'approve' || kind === 'skip') n.delete(slotId);
  return n;
}

export default function AdminBrandEnginePage() {
  const [params, setParams] = useSearchParams();
  const brandId = params.get('brand');
  const weekParam = params.get('week') ?? undefined;
  const [brands, setBrands] = useState<Brand[] | null>(null);
  const [data, setData] = useState<QueueWeek | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => t === params.get('tab')) ?? 'today');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [linkRefused, setLinkRefused] = useState<string | null>(null);
  const [sentBack, setSentBack] = useState<Set<string>>(new Set());

  // The brand bar above every marketing page is the brand choice. Picking another brand there opens that brand's
  // week here (before, this page kept showing the brand in its URL whatever the bar said). On arrival the URL wins
  // (an approval email opens its own brand) and the bar is moved to match it.
  const bar = useOptionalMarketingBrand();
  const barBrand = bar && bar.brandId !== ALL_BRANDS ? bar.brandId : null;
  const seenBar = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!bar) return;
    if (seenBar.current === undefined) {
      seenBar.current = brandId ?? barBrand;
      if (brandId && bar.brandId !== brandId) bar.setBrandId(brandId);
      else if (!brandId && barBrand) setParams({ brand: barBrand });
      return;
    }
    if (barBrand && barBrand !== seenBar.current) {
      seenBar.current = barBrand;
      if (barBrand !== brandId) setParams({ brand: barBrand, tab });
    }
  }, [bar, barBrand, brandId, setParams, tab]);

  useEffect(() => {
    listBrands().then((r) => setBrands(r.brands)).catch(() => setBrands([]));
  }, []);

  const refresh = useCallback(async () => {
    if (!brandId) return;
    try {
      setData(await queue.getWeek(brandId, weekParam));
      setLoad('ready');
    } catch (err) {
      setLoad(loadStateFor(err));
    }
  }, [brandId, weekParam]);

  useEffect(() => { setLoad('loading'); setData(null); setSelected(null); refresh(); }, [refresh]);

  // Today is derived from the week by date, the server's own rule (today_slots = the week's slots dated
  // today), so a post moved to another day leaves Today at once instead of on the next reload.
  const replace = (next: QueueSlot) => setData((d) => {
    if (!d) return d;
    const week = d.week.map((s) => (s.id === next.id ? merge(s, next) : s));
    return { ...d, week, today_slots: week.filter((s) => s.local_date === d.today) };
  });

  const onAction = async (slot: QueueSlot, action: QueueAction): Promise<boolean> => {
    if (!brandId) return false;
    const revision = slot.item?.revision ?? 1;
    setBusy(slot.id);
    setErrors((e) => ({ ...e, [slot.id]: '' }));
    setLinkRefused(null);
    try {
      const { next, back } = await runAction(brandId, slot, action, revision);
      replace(next);
      setSentBack((s) => nextSentBack(s, slot.id, back, action.kind));
      return true;
    } catch (err) {
      setErrors((e) => ({ ...e, [slot.id]: errorText(err, 'That did not go through. Reload and try again.') }));
      if (errorClass(err) === 'LinkPlacement') setLinkRefused(slot.id);
      // The post changed under us: show the current version so the next tap is on what is really there.
      if (errorClass(err) === 'StaleRevision') await refresh();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const brand = brands?.find((b) => b.id === brandId) ?? null;
  const card = (s: QueueSlot) => (
    <QueuePostCard key={s.id} slot={s} sentBack={sentBack.has(s.id)} busy={busy === s.id} error={errors[s.id] || null} linkRefused={linkRefused === s.id} onAction={onAction} />
  );

  if (!brandId) return <BrandPicker brands={brands} onPick={(id) => setParams({ brand: id })} />;

  return (
    <div className="be-page container-fluid px-2 px-sm-3 py-3" data-testid="brand-engine-page">
      <h1 className="h4 mb-0">{brand?.name ?? 'Brand engine'}</h1>
      <p className="text-secondary small mb-2">You approve every post before it goes out. Times are Central Time (CT).</p>

      <LoadNotice load={load} onRetry={() => { setLoad('loading'); refresh(); }} />

      {load === 'ready' && data && (
        <>
          <TabBar tab={tab} todayCount={data.today_slots.length} onTab={setTab} />

          {tab === 'today' && (
            <section role="tabpanel" data-testid="today-panel">
              {data.today_slots.length === 0 && <p className="text-secondary small">Nothing is planned for today.</p>}
              {data.today_slots.map(card)}
            </section>
          )}
          {tab === 'week' && (
            <WeekPanel brandId={brandId} data={data} sentBack={sentBack} selected={selected} onSelect={setSelected}
              card={card} onWeek={(week) => setParams({ brand: brandId, week })} />
          )}

          {tab === 'ideas' && <IdeasPanel brandId={brandId} />}
          {tab === 'videos' && <VideosPanel brandId={brandId} />}
          {tab === 'results' && <ResultsPanel brandId={brandId} />}
        </>
      )}
    </div>
  );
}
