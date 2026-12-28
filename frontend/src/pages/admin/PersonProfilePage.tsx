import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { PageHeader, SectionCard } from '../../components/admin/shell';
// The SAME component the Lead detail page renders. Reused rather than rebuilt:
// it is 504 lines of stage analysis, velocity, stall detection and an engagement
// chart, and a second implementation would drift from it within a release.
import JourneyTimeline from '../../components/admin/JourneyTimeline';
import ActivityTimeline from '../../components/admin/ActivityTimeline';
import AddNoteForm from '../../components/admin/AddNoteForm';
import ScheduleAppointmentModal from '../../components/admin/ScheduleAppointmentModal';
// Extracted from AdminLeadDetailPage so both pages share ONE write path. This
// profile is meant to replace that page, and two implementations of a write
// drift — with the unwatched one still writing.
import LeadPipelineBar from '../../components/admin/lead/LeadPipelineBar';
import LeadStatusNotes from '../../components/admin/lead/LeadStatusNotes';
import LeadStrategyPrep from '../../components/admin/lead/LeadStrategyPrep';
// The programme panels an audit of every person-keyed table added on 2026-09-09.
// Each is its own module: the page was already 934 lines before they arrived.
import ClassActivityTab from '../../components/admin/person/ClassActivityTab';
import WorkTab from '../../components/admin/person/WorkTab';
import CommunicationsTab from '../../components/admin/person/CommunicationsTab';
import StrategyBriefPanel from '../../components/admin/person/StrategyBriefPanel';
import AccountTab from '../../components/admin/person/AccountTab';
import GrowthTab from '../../components/admin/person/GrowthTab';
import type { TimelineEvent } from '../../adminOs/personTypes';
import { refForApi } from '../../adminOs/personLink';
import { usePersonProfile } from '../../components/admin/person/usePersonProfile';
import PersonKpiRow from '../../components/admin/person/PersonKpiRow';
import PersonHeaderActions from '../../components/admin/person/PersonHeaderActions';
import { buildPersonTabs } from '../../adminOs/personTabs';
import type { TabKey } from '../../adminOs/personTabs';
import AcquisitionTab from '../../components/admin/person/AcquisitionTab';
import RawEventDrawer from '../../components/admin/person/RawEventDrawer';
import TimelineTab from '../../components/admin/person/TimelineTab';
import AppointmentsAutomationTab from '../../components/admin/person/AppointmentsAutomationTab';
import DataTrustTab from '../../components/admin/person/DataTrustTab';
import EnrolmentsTab from '../../components/admin/person/EnrolmentsTab';
import ExplorerScoreTab from '../../components/admin/person/ExplorerScoreTab';
import SalesReadinessTab from '../../components/admin/person/SalesReadinessTab';
import PaymentRecordTab from '../../components/admin/person/PaymentRecordTab';
import SiteActivityTab from '../../components/admin/person/SiteActivityTab';
import { LeadFieldSourceSection } from '../../components/admin/lead/LeadFieldSource';
import { LeadCardTapsSection } from '../../components/admin/lead/LeadCardTaps';

/**
 * The canonical 360° person profile.
 *
 * ── LAYOUT ──────────────────────────────────────────────────────────────────
 *
 * Progressive disclosure, as the brief asks: a KPI row you can read at a glance,
 * then TABS per domain, then detail inside each. The first version stacked every
 * section vertically, so the page was a long scroll of half-empty cards and the
 * timeline — the thing actually worth reading — sat below three panels of single
 * facts.
 *
 * ── PERMISSIONS ─────────────────────────────────────────────────────────────
 *
 * A tab exists only if the API sent its panel. Nothing is hidden here: a panel
 * the caller may not see was never fetched and is not in the payload, so this
 * component cannot widen access. T212 added a panel and introduced NO new
 * permission path: `personProfileService.mayReadPanel` remains the only
 * authority, and `withheldPanels` is what lets this page say what it is not
 * showing instead of leaving a silent gap.
 *
 * ── WHAT THIS FILE IS, AFTER THE 2026-10-11 SPLIT ───────────────────────────
 *
 * A shell: fetch, tab state, header, nav, and one line per tab. It was 1,076
 * lines with a 998-line component, against CLAUDE.md's 500-line file and
 * 100-line function ceilings, and the rule is that the next change to an
 * oversize file splits it before adding new code. Eight panels moved to
 * `components/admin/person/` and the tab registry to `adminOs/personTabs`,
 * which also made the registry unit-testable without a DOM or a mocked client.
 *
 * AO4.2 (2026-11-29) took the header and the fetches out, as this note asked: the profile data and the lead-sourced
 * panels are `usePersonProfile`, the KPI row is `PersonKpiRow`, the badges and buttons are `PersonHeaderActions`.
 * Student 360 (admissions-ops/students/:ref) reads the same hook and row. What remains is the tab state, the deep-link
 * effect and the tab switch, which is page-level.
 */

export default function PersonProfilePage() {
  // A REF, not necessarily an email. Admin surfaces link with whatever they
  // hold — `lead:123` and `enrollment:<uuid>` are resolved by the API — so the
  // route segment is opaque here and `profile.email` is the resolved identity.
  const { ref: rawRef } = useParams<{ ref: string }>();
  const personRef = refForApi(rawRef);
  // ?tab= is a DEFAULT chosen by whoever linked here, not a lock. An unknown
  // tab, or one this caller may not see, falls through to the usual first tab.
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');

  const { profile, error, loading, load, visitor, tempHistory, journeyTouchpoints } = usePersonProfile(personRef);
  const [tab, setTab] = useState<TabKey>('timeline');
  const [showAppointment, setShowAppointment] = useState(false);
  // Bumped after any write so the activity timeline reflects it immediately.
  const [activityKey, setActivityKey] = useState(0);
  // The brief's third disclosure level: summary, then domain sections, then the raw record behind a single event.
  const [rawEvent, setRawEvent] = useState<TimelineEvent | null>(null);

  // Only tabs whose panel the API actually sent. The registry itself is a
  // pure function in `adminOs/personTabs` -- see its docblock for why it is
  // not inline any more, and for why the two kinds of absence differ.
  const tabs = useMemo(
    () => buildPersonTabs(profile, tempHistory?.length ?? null, journeyTouchpoints),
    [profile, tempHistory, journeyTouchpoints],
  );

  // Applied ONCE per load. Without the ref the effect would re-apply ?tab= every
  // time `tab` changed, so clicking away from the requested tab would snap
  // straight back to it. A ref rather than an eslint-disable: every dependency
  // stays declared, and `react-hooks/exhaustive-deps` is not registered in this
  // project's config, so suppressing it is itself a build error.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (!tabs.length) return;
    if (!deepLinkApplied.current && requestedTab && tabs.some((t) => t.key === requestedTab)) {
      deepLinkApplied.current = true;
      setTab(requestedTab as TabKey);
      return;
    }
    if (!tabs.some((t) => t.key === tab)) setTab(tabs[0].key);
  }, [tabs, tab, requestedTab]);

  const acq = profile?.acquisition;

  return (
    <div className="container-fluid py-4">
      <PageHeader
        title={profile?.name || profile?.email || personRef}
        subtitle={
          profile && (profile.title || profile.company)
            ? [profile.title, profile.company].filter(Boolean).join(' · ')
            : profile?.email || personRef
        }
        icon="user-3-line"
        breadcrumb={[
          { label: 'Admin', to: '/admin/dashboard' },
          { label: 'People', to: '/admin/people' },
          { label: profile?.name || 'Profile' },
        ]}
        actions={<PersonHeaderActions profile={profile} onSchedule={() => setShowAppointment(true)} />}
      >
        {profile && <PersonKpiRow profile={profile} />}
      </PageHeader>

      {loading && !profile && (
        <div className="text-center py-5"><div className="spinner-border text-primary" /></div>
      )}
      {error && <div className="alert alert-danger">{error}</div>}

      {profile && (
        <>
          {profile.withheldPanels.length > 0 && (
            <div className="alert alert-secondary py-2 px-3 small mb-3">
              <i className="ri-lock-line me-1" />
              Your role does not include <strong>{profile.withheldPanels.join(', ')}</strong>.
              Those sections were not loaded.
            </div>
          )}

          {/* The lead page's pipeline bar — same component, one write path. */}
          {acq?.leadId && (
            <SectionCard className="mb-3">
              <LeadPipelineBar
                leadId={acq.leadId}
                stage={acq.pipelineStage}
                onChanged={() => setActivityKey((k) => k + 1)}
              />
            </SectionCard>
          )}

          <ul className="nav nav-tabs mb-4">
            {tabs.map((t) => (
              <li className="nav-item" key={t.key}>
                <button
                  type="button"
                  className={`nav-link ${tab === t.key ? 'active' : ''}`}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                  {t.count !== undefined && <span className="badge text-bg-light ms-2">{t.count}</span>}
                </button>
              </li>
            ))}
          </ul>

          {/* ── Timeline ─────────────────────────────────────────────────── */}
          {tab === 'timeline' && profile.timeline && (
            <TimelineTab
              events={profile.timeline}
              domains={profile.timelineDomains ?? []}
              onSelect={setRawEvent}
            />
          )}

          {/* ── Journey ──────────────────────────────────────────────────── */}
          {tab === 'journey' && acq?.leadId && (
            <JourneyTimeline leadId={acq.leadId} />
          )}

          {/* ── Acquisition ──────────────────────────────────────────────── */}
          {tab === 'acquisition' && (
            <AcquisitionTab
              acq={acq}
              email={profile.email}
              company={profile.company}
              intentSuppressedReason={profile.intentSuppressedReason}
              visitor={visitor}
              tempHistory={tempHistory}
            />
          )}
          {/* Synapse Connect: where Ali met them (SC2.3) and what they tapped on his card (SC8.2).
              Both render nothing for other leads. They live here because /admin/leads/:id now
              redirects to this page; the retired lead page they were first mounted on is unreachable. */}
          {tab === 'acquisition' && acq?.leadId && (
            <>
              <LeadFieldSourceSection leadId={acq.leadId} />
              <LeadCardTapsSection leadId={acq.leadId} />
            </>
          )}

          {/* ── Explorer score (T212) ────────────────────────────────────── */}
          {tab === 'explorer' && <ExplorerScoreTab panel={profile.explorerScore} />}
          {tab === 'readiness' && (
            <SalesReadinessTab
              score={profile.salesReadiness}
              freshness={profile.salesReadinessFreshness}
            />
          )}

          {/* ── Notes & activity ─────────────────────────────────────────── */}
          {tab === 'notes' && acq?.leadId && (
            <div className="row g-3">
              <div className="col-lg-5">
                <SectionCard title="Status & notes">
                  <LeadStatusNotes
                    leadId={acq.leadId}
                    initialStatus={acq.status}
                    initialNotes={acq.notes}
                    onSaved={() => setActivityKey((k) => k + 1)}
                  />
                </SectionCard>
                <div className="mt-3">
                  <SectionCard title="Add activity">
                    <AddNoteForm leadId={acq.leadId} onNoteAdded={() => setActivityKey((k) => k + 1)} />
                  </SectionCard>
                </div>
              </div>
              <div className="col-lg-7">
                <SectionCard title="Activity timeline">
                  <ActivityTimeline leadId={acq.leadId} refreshKey={activityKey} />
                </SectionCard>
              </div>
            </div>
          )}

          {/* ── Strategy prep ────────────────────────────────────────────── */}
          {tab === 'strategy' && (
            <>
              <StrategyBriefPanel personRef={personRef} stage={profile.stage} />
              {acq?.leadId && <LeadStrategyPrep leadId={acq.leadId} />}
            </>
          )}

          {tab === 'class' && (
            <ClassActivityTab classActivity={profile.classActivity} curriculum={profile.curriculum} />
          )}

          {tab === 'communications' && <CommunicationsTab communications={profile.communications} personRef={personRef} />}

          {tab === 'work' && <WorkTab work={profile.work} />}

          {tab === 'account' && (
            <AccountTab account={profile.account} billing={profile.billingDetail} />
          )}

          {tab === 'growth' && (
            <GrowthTab
              skills={profile.skills}
              mentor={profile.mentor}
              content={profile.content}
              community={profile.community}
              context={profile.profileContext}
            />
          )}

          {/* ── Appointments & automation ────────────────────────────────── */}
          {/* ── Appointments & automation ────────────────────────────────── */}
          {tab === 'engagement' && (
            <AppointmentsAutomationTab
              appointments={profile.appointments}
              automation={profile.automation}
            />
          )}

          {/* ── Programme ────────────────────────────────────────────────── */}
          {/* ── Programme ────────────────────────────────────────────────── */}
          {tab === 'learning' && profile.learning && (
            <EnrolmentsTab learning={profile.learning} />
          )}

          {/* ── Billing ──────────────────────────────────────────────────── */}
          {/* ── Billing ──────────────────────────────────────────────────── */}
          {tab === 'billing' && profile.billing && (
            <PaymentRecordTab billing={profile.billing} />
          )}

          {/* ── Site activity ────────────────────────────────────────────── */}
          {/* ── Site activity ────────────────────────────────────────────── */}
          {tab === 'activity' && <SiteActivityTab engagement={profile.engagement} />}
          {/* ── Data & trust ─────────────────────────────────────────────── */}
          {/* ── Data & trust ─────────────────────────────────────────────── */}
          {tab === 'trust' && profile.trust && (
            <DataTrustTab trust={profile.trust} history={profile.history} />
          )}

          {/* ── Raw event drawer ─────────────────────────────────────────── */}
          {rawEvent && (
            <RawEventDrawer
              event={rawEvent}
              personName={profile.name}
              personEmail={profile.email}
              communications={profile.communications}
              onClose={() => setRawEvent(null)}
              onOpenCommunications={() => { setTab('communications'); setRawEvent(null); }}
            />
          )}

          {acq?.leadId && (
            <ScheduleAppointmentModal
              leadId={acq.leadId}
              leadName={profile.name || profile.email}
              show={showAppointment}
              onClose={() => setShowAppointment(false)}
              onCreated={() => { setShowAppointment(false); setActivityKey((k) => k + 1); void load(); }}
            />
          )}
        </>
      )}
    </div>
  );
}
