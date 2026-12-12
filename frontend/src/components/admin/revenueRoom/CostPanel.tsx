import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { fmtCount } from '../revenueFlow/fmtCount';
import {
  BreakEvenTable,
  ConfidenceTag,
  CostComposition,
  CostHeadline,
  CostPanelData,
  CostPerson,
} from './CostPanelView';

/**
 * R28: the cost panel on the Revenue Room board.
 *
 * THE PANEL IS NOT THE PERMISSION
 *
 * This component renders nothing at all on a 403, which looks like the access rule but is not
 * it. The rule lives at the API: the server resolves the tier before it reads anything, so a
 * refused browser never receives a salary to hide. If this file were deleted tomorrow the rule
 * would still hold, which is the test of whether a gate is real.
 *
 * WHY THE EDIT POSTS RATHER THAN KEEPING STATE
 *
 * Ali asked to "adjust the numbers to get a live update". Live has to mean live for the next
 * person who opens the board, not live in one tab, so every edit is written server side and
 * the server returns the recomputed view. The round trip is the point: what comes back is what
 * everyone else will see.
 */

const money = (n: number): string => `$${Math.round(Number.isFinite(n) ? n : 0).toLocaleString('en-US')}`;

const UNITS: Array<{ v: CostPerson['unit']; label: string }> = [
  { v: 'yr', label: '/yr' }, { v: 'mo', label: '/mo' }, { v: 'hr', label: '/hr' },
];
const REGIONS: Array<CostPerson['region']> = ['US', 'India', 'Other'];
/**
 * Settable only on a figure this panel already holds, which the server enforces. Offering it
 * here is what makes a corrected salary stop reading as a guess: five real India salaries were
 * entered on 7 December and every one of them still displayed as an estimate.
 */
const CONFIDENCE: Array<CostPerson['confidence']> = ['measured', 'estimate', 'unknown'];

/** One editable row. Separated so the roster stays readable at a glance. */
function PersonRow({ p, onPatch, busy }: {
  p: CostPerson;
  onPatch: (id: string, patch: Record<string, unknown>) => void;
  busy: boolean;
}) {
  return (
    <tr style={{ opacity: p.active ? 1 : 0.4 }} data-testid={`cost-person-${p.id}`}>
      <td>
        {p.name} <ConfidenceTag value={p.confidence} />
        {/*
          The TAG stays, and the control sits under it. Replacing the tag with the dropdown was
          the obvious build and the wrong one: a word inside a form control does not read at a
          glance, and telling a measured figure from a guess at a glance is the entire reason
          this column exists. The tag is the signal; the select is only how you change it.
        */}
        <div className="mt-1">
          <select
            className="form-select form-select-sm"
            style={{ width: 112, fontSize: '0.75rem' }}
            value={p.confidence}
            disabled={busy}
            aria-label={`Confidence for ${p.name}`}
            onChange={(e) => onPatch(p.id, { confidence: e.target.value })}
          >
            {CONFIDENCE.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {p.note && <div className="small" style={{ color: 'var(--text-muted)' }}>{p.note}</div>}
      </td>
      <td style={{ color: 'var(--text-muted)' }}>{p.role}</td>
      <td>
        <select
          className="form-select form-select-sm"
          value={p.region}
          disabled={busy}
          aria-label={`Region for ${p.name}`}
          onChange={(e) => onPatch(p.id, { region: e.target.value })}
        >
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </td>
      <td className="text-end">
        <input
          type="number"
          className="form-control form-control-sm text-end"
          style={{ width: 96, display: 'inline-block' }}
          defaultValue={p.amount}
          disabled={busy}
          aria-label={`Pay for ${p.name}`}
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v !== p.amount) onPatch(p.id, { amount: v });
          }}
        />
      </td>
      <td>
        <select
          className="form-select form-select-sm"
          value={p.unit}
          disabled={busy}
          aria-label={`Pay unit for ${p.name}`}
          onChange={(e) => onPatch(p.id, { unit: e.target.value })}
        >
          {UNITS.map((u) => <option key={u.v} value={u.v}>{u.label}</option>)}
        </select>
      </td>
      <td className="text-end" style={{ whiteSpace: 'nowrap' }}>{money(p.monthlyCost)}</td>
      <td>
        <input
          type="checkbox"
          checked={p.active}
          disabled={busy}
          aria-label={`${p.name} in scope`}
          onChange={(e) => onPatch(p.id, { active: e.target.checked })}
        />
      </td>
    </tr>
  );
}

/**
 * Exported pure so the two tiers can be rendered against fixtures.
 * `renderToStaticMarkup` never runs effects, so the page's own fetch cannot populate this.
 */
export function CostPanelBody({ data, onPatchPerson, busy = false }: {
  data: CostPanelData;
  onPatchPerson?: (id: string, patch: Record<string, unknown>) => void;
  busy?: boolean;
}) {
  const categories = data.categories ?? [
    { label: 'Salaries and contractors', monthly: data.totals.payroll },
    { label: 'Part-time mentors and instructors', monthly: data.totals.commission },
    { label: 'Tools, advertising and overhead', monthly: data.totals.other },
    { label: 'Payment processing', monthly: data.totals.processingFees },
  ];

  return (
    <div data-testid={`cost-panel-${data.access}`}>
      <CostHeadline totals={data.totals} />
      <CostComposition categories={categories} />

      {data.access === 'full' && data.people && (
        <>
          <h6 className="mt-4 mb-1">Who is in the number</h6>
          <p className="small" style={{ color: 'var(--text-muted)' }}>
            {fmtCount(data.totals.headcount)} people in scope. Pay converts from whatever unit you
            enter it in. Region picks which cost-to-maintain rate applies, and the two differ a
            great deal, so it is worth getting right.
          </p>
          <div className="table-responsive">
            <table className="table table-sm" style={{ fontSize: 12 }}>
              <thead className="table-light">
                <tr>
                  <th scope="col">Person</th><th scope="col">Role</th><th scope="col">Region</th>
                  <th scope="col" className="text-end">Pay</th><th scope="col">Unit</th>
                  <th scope="col" className="text-end">Monthly cost</th><th scope="col">In</th>
                </tr>
              </thead>
              <tbody>
                {data.people.map((p) => (
                  <PersonRow key={p.id} p={p} busy={busy} onPatch={onPatchPerson ?? (() => {})} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h6 className="mt-4 mb-1">Break-even</h6>
      <BreakEvenTable rows={data.breakEven} />

      {data.lastEdited?.at && (
        <p className="small mt-2 mb-0" style={{ color: 'var(--text-muted)' }} data-testid="cost-last-edited">
          Last adjusted by {data.lastEdited.by ?? 'someone'} on {data.lastEdited.at}.
        </p>
      )}
    </div>
  );
}

/**
 * The refusal, rendered rather than swallowed.
 *
 * Exported pure for the same reason `CostPanelBody` is: `renderToStaticMarkup` never runs the
 * wrapper's effect, so a refusal state reached only through a fetch cannot be asserted. The
 * untestable version of this is exactly the one that shipped as a blank card.
 *
 * `reason` is the server's own sentence, which names the address the gate read. It is NOT
 * reworded here: a second copy of the rule in the client would be the copy that goes stale.
 */
export function CostPanelRefused({ reason }: { reason: string }) {
  return (
    <p className="small mb-0" style={{ color: 'var(--text-muted)' }} data-testid="cost-panel-forbidden">
      {reason}
    </p>
  );
}

/**
 * The fetching wrapper.
 *
 * ── A REFUSAL IS SHOWN, NOT SWALLOWED ────────────────────────────────────────────────────
 *
 * This used to `return null` on a 403, which left the board carrying a card headed "What it
 * costs to run this" with nothing underneath it. That is indistinguishable from a panel that
 * failed to load, and on 2026-12-06 it cost Ali an evening: refused on a second admin login of
 * his own, he saw an empty card and reported the panel missing. The 403 body already carried
 * the reason and the address it had read; the UI threw it away.
 *
 * So the refusal is rendered. It is deliberately quiet - muted body text, no alert styling -
 * because for most admins this is a boundary working correctly rather than a fault, and an
 * amber banner on every load would read as a broken page to people who are simply not on the
 * list.
 */
export default function CostPanel() {
  const [data, setData] = useState<CostPanelData | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A rejected edit, shown beside the panel rather than instead of it. */
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/api/admin/commercialization/cost-panel')
      .then((r) => { if (alive) setData(r.data?.data ?? null); })
      .catch((e) => {
        if (!alive) return;
        // The server's own words. The fallback matters: a 403 from a proxy, or any shape this
        // client did not expect, must still say something rather than render an empty card.
        if (e?.response?.status === 403) {
          setForbidden(e?.response?.data?.message
            || 'This panel is limited to named accounts, and this login is not one of them.');
        } else setError(e?.response?.data?.error || 'Could not load the cost panel.');
      });
    return () => { alive = false; };
  }, []);

  const patchPerson = useCallback((id: string, patch: Record<string, unknown>) => {
    setBusy(true);
    setNotice(null);
    api.put('/api/admin/commercialization/cost-panel/person', { personId: id, ...patch })
      .then((r) => { setData(r.data?.data ?? null); setNotice(null); })
      // A REFUSED EDIT IS NOT A BROKEN PANEL. Routing this to `setError` replaced the whole
      // card with one line, so a rejected relabel looked like an outage and took the numbers
      // off the screen with it. Prefer the server's sentence (`detail`) over its error code,
      // and leave the panel standing.
      .catch((e) => setNotice(
        e?.response?.data?.detail
        || e?.response?.data?.message
        || 'That change did not save.',
      ))
      .finally(() => setBusy(false));
  }, []);

  // Not an error and not an empty state: this viewer is not entitled to the panel, and is
  // told so in the server's own words rather than left looking at an empty card.
  if (forbidden) return <CostPanelRefused reason={forbidden} />;
  if (error) {
    return <div className="alert alert-warning mb-0" role="alert" data-testid="cost-panel-error">{error}</div>;
  }
  if (!data) return <p className="small" style={{ color: 'var(--text-muted)' }}>Loading costs...</p>;

  return (
    <>
      {notice && (
        <div
          className="alert alert-warning d-flex align-items-start gap-2 mb-3"
          role="alert"
          data-testid="cost-panel-notice"
        >
          <span className="flex-grow-1">{notice}</span>
          <button
            type="button"
            className="btn-close"
            aria-label="Dismiss"
            onClick={() => setNotice(null)}
          />
        </div>
      )}
      <CostPanelBody data={data} busy={busy} onPatchPerson={data.canEdit ? patchPerson : undefined} />
    </>
  );
}
