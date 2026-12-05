import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCampus } from './CampusContext';
import { useCampusView } from './useCampusView';
import { useCampusOnAir } from './campusOnAir';
import { accessLabel, enrollCta } from './campusAccess';
import { buildingName, roomLabel } from './campusMap';
import type { CampusBuilding } from './campusMap';
import { routeBuildings } from './campusPlan';
import { desksForBuilding } from './campusPeople';
import { explorerPath } from './campusPath';
import { tourFor } from './tourSteps';
import { useIsMgmt } from './campusMgmt';
import WhoIsHere from './WhoIsHere';
import StaffDesk from './StaffDesk';
import ExplorerPath from './ExplorerPath';
import AdminLink from './AdminLink';
import CampusSettingsPanel from './CampusSettingsPanel';
import { trapTab } from './focusTrap';
import { useReturnFocus } from './useReturnFocus';
import { subOf } from './campusArrival';
import { BUILDING_ICON, CAMPUS_BUILDINGS } from './campusMap';
import { WF_KEYS } from './wayfinderIndex';
import type { BuildingId } from './campusMap';
import './campusPanels.css';

/**
 * The campus as a list (C2; C11 parity): everything the map tells you about a building, without the map. For each building:
 * its name and access, on air now, its stop number on today's plan, who is here (count and named people), the AI staff
 * desks, and its rooms (admin rooms by the same rule as the card). The Main Gate is listed too, with the Explorer's path to
 * enrolling. The bar offers the tour, My look and Settings, as the map's bar does. A filter narrows buildings and rooms and
 * announces the count.
 *
 * C23 (WP-10, D:1310 and D:3519-3531): the plan rows read "1." or "✓" with their building; the filter also matches the
 * building's line and the prototype's keywords; Workplace names call it the HQ directory; a press on the dim backdrop closes;
 * a members-only building tells an Explorer what enrolling unlocks.
 */

export default function CampusListView(): React.ReactElement | null {
  const { layer, settings, closeLayer, presence, presenceError, staffDesks, planStops, startTour, openMe, openMap, enterThroughDoor } = useCampus();
  const { buildings, accessOf, audience, isExplorer } = useCampusView();
  const { buildings: onAir } = useCampusOnAir();
  const isMgmt = useIsMgmt();
  const [q, setQ] = useState('');
  const open = layer === 'list';
  const input = useRef<HTMLInputElement | null>(null);
  useReturnFocus(open);
  useEffect(() => { if (open) { setQ(''); input.current?.focus(); } }, [open]);
  if (!open) return null;

  const wp = settings.workplaceNames;
  const route = planStops ? routeBuildings(planStops) : [];
  const hasTour = !!tourFor(audience, buildings, accessOf, wp);
  const needle = q.trim().toLowerCase();
  const title = wp ? 'HQ directory' : 'Campus directory';
  const shown = buildings.map((b) => {
    const name = buildingName(b, wp);
    // the building matches on its name, its line and the prototype's keywords (then every room shows); else room by room
    const whole = !needle || `${name} ${subOf(b, audience, wp) ?? ''} ${WF_KEYS[b.id as BuildingId] ?? ''}`.toLowerCase().includes(needle);
    const rooms = b.rooms.filter((r) => whole || roomLabel(r, wp).toLowerCase().includes(needle));
    return { b, name, rooms, whole };
  }).filter((x) => x.whole || x.rooms.length > 0);
  const planPlace = (id: BuildingId | null) => { const pb = id ? CAMPUS_BUILDINGS.find((x) => x.id === id) : undefined; return pb ? buildingName(pb, wp) : null; };

  const facts = (b: CampusBuilding) => {
    const stop = route.indexOf(b.id);
    return (
      <>
        {onAir.has(b.id) && <p className="cm-list-fact is-live" data-testid={`cm-list-onair-${b.id}`}>On air now</p>}
        {stop >= 0 && <p className="cm-list-fact" data-testid={`cm-list-stop-${b.id}`}>Today's plan: stop {stop + 1}</p>}
      </>
    );
  };

  return (
    <div className="cm-layer cm-list" role="dialog" aria-modal="true" aria-label={title} data-testid="cm-list" tabIndex={-1}
      onKeyDown={(e) => { if (e.key === 'Escape') closeLayer(); else trapTab(e); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) closeLayer(); }}>
      <div className="cm-layer-bar">
        <strong>{title}</strong>
        <input ref={input} className="cm-filter" placeholder="Filter buildings and rooms" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter buildings and rooms" />
        {hasTour && <button type="button" className="cm-link" onClick={() => startTour('list_view')} data-testid="cm-list-tour">Take the tour</button>}
        <button type="button" className="cm-link" onClick={() => { closeLayer(); openMe(); }} data-testid="cm-list-look">My look</button>
        <CampusSettingsPanel variant="bar" />
        <button type="button" className="cm-btn is-secondary" onClick={closeLayer} aria-label={`Close ${title.toLowerCase()}`}>Close</button>
      </div>
      <p className="cm-list-intro">Every building and room, as a list. Works with a keyboard and screen reader, and opens the same pages as the map.</p>
      {presenceError && <p className="cm-layer-warn cm-list-warn" role="status">We can't load who's online right now.</p>}
      <div className="cm-list-body">
        {/* C11b: today's plan first, as the prototype's directory */}
        {!needle && planStops && planStops.length > 0 && (
          <section className="cm-list-plan" aria-labelledby="cm-list-plan-h" data-testid="cm-list-plan">
            <h2 id="cm-list-plan-h"><span aria-hidden="true">📋 </span>Today&rsquo;s plan</h2>
            <ol>{planStops.map((s, i) => {
              const at = planPlace(s.buildingId);
              return (
                <li key={s.key}><button type="button" className="cm-link" onClick={() => { closeLayer(); enterThroughDoor(s.route, null); }}>
                  <span className="cm-list-plan-n">{s.done ? <><span aria-hidden="true">✓</span><span className="cm-sr-only">Done:</span></> : `${i + 1}.`}</span> {s.title}{at && <small className="cm-list-plan-at"> {at}</small>}
                </button></li>
              );
            })}</ol>
          </section>
        )}
        {shown.map(({ b, name, rooms }) => {
          const chip = accessLabel(accessOf(b));
          const desks = desksForBuilding(staffDesks, b.id, audience);
          return (
            <section key={b.id} className={`cm-list-bld cm-b-${b.id}`} data-building={b.id} aria-labelledby={`cm-list-h-${b.id}`}>
              <h2 id={`cm-list-h-${b.id}`}><span className="cm-list-ic" aria-hidden="true">{BUILDING_ICON[b.id] ?? ''}</span>{name}{chip && <small className="cm-nav-chip">{accessOf(b) === 'locked' && <span aria-hidden="true">🔒 </span>}{chip}</small>}</h2>
              {subOf(b, audience, settings.workplaceNames) && <p className="cm-list-line">{subOf(b, audience, settings.workplaceNames)}</p>}
              {facts(b)}
              <WhoIsHere presence={presence?.[b.id]} error={presenceError} loading={presence === null && !presenceError} />
              {rooms.length > 0 && (
                <ul>
                  {rooms.map((r) => (
                    <li key={r.route}>
                      {r.admin ? <AdminLink label={roomLabel(r, wp)} route={r.route} className="cm-list-room" isMgmt={isMgmt} />
                        : r.planned ? <span aria-disabled="true">{roomLabel(r, wp)} (opening soon)</span>
                          : <Link to={r.route} onClick={closeLayer}>{roomLabel(r, wp)}</Link>}
                    </li>
                  ))}
                </ul>
              )}
              {isExplorer && accessOf(b) === 'locked' && <Link className="cm-list-unlock" to={enrollCta(b).to} onClick={closeLayer} data-testid={`cm-list-unlock-${b.id}`}>See what enrolling unlocks</Link>}
              {b.id !== 'gate' && <button type="button" className="cm-list-walk" onClick={() => openMap(b.id as BuildingId)} data-testid={`cm-list-walk-${b.id}`}>Walk there on the map</button>}
              {desks.length > 0 && <div className="cm-desks">{desks.map((d) => <StaffDesk key={d.id} desk={d} onMessaged={closeLayer} />)}</div>}
              {b.id === 'gate' && isExplorer && (
                <ExplorerPath onNavigate={closeLayer} model={explorerPath(buildings, accessOf, wp, desks.some((d) => d.id === 'maya' && d.on_duty))} />
              )}
            </section>
          );
        })}
        {shown.length === 0 && <p className="cm-empty">No building or room matches "{q}".</p>}
        {/* C11: the filter result is announced, as Where to already does. */}
        <span className="cm-sr-only" aria-live="polite" data-testid="cm-list-count">
          {needle ? `${shown.length} ${shown.length === 1 ? 'building' : 'buildings'} match` : ''}
        </span>
      </div>
    </div>
  );
}
