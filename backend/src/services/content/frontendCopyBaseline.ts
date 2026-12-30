/**
 * frontendCopyBaseline — the frozen, SHRINK-ONLY high-water mark for banned-word copy in
 * `frontend/src/pages` and `frontend/src/components`.
 *
 * WHY A BASELINE AND NOT A CLEAN GATE. The rule was already being broken 287 times across 71
 * files when this was written, and a lint that simply fails cannot be merged: it would block
 * every unrelated pull request until a 71-file copy rewrite lands, so it would be turned off
 * instead. A baseline makes the existing breach a tracked, named number and gates the only
 * thing that can still be prevented today - a NEW one.
 *
 * AND IT IS WORKING AS INTENDED: **278 across 70 files** since 2026-10-13, when EnrollPage.tsx
 * went to zero. The ratchet forced that improvement into this file rather than letting it pass
 * silently, which is exactly what it is for.
 *
 * WHY SHRINK-ONLY AND NOT "AT MOST". The ratchet requires EXACT equality per file, in both
 * directions. Going up is a new violation. Going DOWN also fails, with the new number in the
 * message, and an entry that reaches zero must be deleted outright. That is what stops the
 * baseline from quietly becoming a permanent allowance: every improvement is forced into this
 * file, so the number here is always what is actually in the tree, and "advisory forever" is
 * structurally unavailable.
 *
 * WHAT A NUMBER COUNTS. Occurrences, not lines: `'Free Access ✓' : 'Grant Free Access'` is two.
 * The classification is `bannedCopyScanner`'s - comments, import paths, registry keys and
 * machinery attributes are excluded there and are not counted here.
 *
 * MEASURED 2026-10-06 against the worktree at `workstream/enterprise-agents`:
 *   1,059 files scanned, 436 raw occurrences of the word, classified as
 *   287 copy + 122 comment + 13 jsx-attribute + 4 url-or-path + 3 identifier
 *   + 3 claim-key + 2 dotted-key + 2 object-key = 436, nothing unclassified.
 *
 * HOW TO CHANGE IT. Fix the copy, run the suite, and paste the number the failure tells you.
 * Never raise an entry to make a build pass - raising one is the thing this file exists to
 * prevent. Approved replacements are "$0 to start" and "No card needed" (40 TAC 807.172(d)).
 */

/** Repo-relative paths with forward slashes, mapped to the exact number of copy occurrences. */
export const FRONTEND_COPY_BASELINE: Readonly<Record<string, number>> = {
  'frontend/src/components/AdvisoryCTABlock.tsx': 2,
  'frontend/src/components/Layout/PublicFooter.tsx': 2,
  'frontend/src/components/admin/PersonHistoryDrawer.tsx': 3,
  'frontend/src/components/admin/revenue/ExplorerRosterModal.tsx': 1,
  'frontend/src/components/admin/revenue/UpcomingPaymentsCard.tsx': 1,
  'frontend/src/components/admin/revenue/format.ts': 1,
  'frontend/src/components/explorerGrowth/ContentTab.tsx': 1,
  'frontend/src/components/growthJourney/ClassificationTab.tsx': 1,
  'frontend/src/components/growthJourney/ContentRulesTable.tsx': 1,
  'frontend/src/components/membership/MembershipLanding.tsx': 3,
  'frontend/src/components/membership/personaContent.ts': 13,
  'frontend/src/components/portal/lesson/ImplementationTask.tsx': 1,
  'frontend/src/components/publicV2/HeroPlatformV8.tsx': 1,
  'frontend/src/components/publicV2/HeroServicesV8.tsx': 1,
  'frontend/src/components/publicV2/OpenPlatform.tsx': 2,
  'frontend/src/components/publicV2/chrome/chromeNav.ts': 1, // 2026-12-29: the footer's one "Free workspace" link moved here from PublicFooterV2.tsx (v6 chrome); same link, not a new one
  'frontend/src/components/timeline/claudeStudioParse.ts': 1,

  // ── frontend/src/config — brought into scope by C5.12 on 2026-11-02 ──────────────────
  // These 21 occurrences are not new copy. They were always in the tree and simply went
  // uncounted, because the lint covered `pages` and `components` only. Each is recorded with
  // what it actually is, so the next reader knows which are advertising (and must go when the
  // CTA decision lands) and which are a different sense of the word.
  //
  // Nothing here is reworded in this change, deliberately: the primary CTA label is Ali's
  // decision, and C10.1 is mid-measurement on checkout conversion, so a site-wide copy change
  // now would make October's 2-of-14 against July's 19-of-37 unattributable.
  //
  // ADVERTISING - these are the ones that have to go.
  'frontend/src/config/primaryCta.ts': 1, // the primary CTA label itself, the most-rendered instance on the site
  // 2026-11-15: new file. Train starts on a free account, worded as
  // COMPARE_ROWS already words it on /pricing.
  'frontend/src/config/v2ServicePages.ts': 1, // 2026-11-16: 2 -> 1, Train's FAQ left the page (the model's Train page has none)
  'frontend/src/config/v2Pricing.ts': 8, // 2026-11-14: 9 -> 8, the pricing FAQ was replaced with the Build/Guide/Train six
  'frontend/src/config/v2Platform.ts': 5, // "Free company workspace" as a feature label, value and progress row
  'frontend/src/config/v2Content.ts': 1, // next-step prompt pointing at the workspace
  'frontend/src/config/v2Services.ts': 1, // next-step prompt pointing at the workspace
  'frontend/src/config/v2Signup.ts': 1, // post-signup confirmation line
  // PUBLISHED CLAIM - do not edit here. `publicWording` is the registry's own approved text and
  // changing it changes a published claim, which is governed by C0.6 (Claim Registry), not by
  // this lint. It is counted so the breach is visible, and routed to the right owner.
  'frontend/src/config/claimsRegistry.ts': 2,
  // VERB SENSE, kept - "Free Up Staff" is an outcome label meaning release capacity, not an
  // offer. The scanner's exclusions are syntactic (comment, identifier, object-key and so on),
  // so a legitimate verb sense in user-facing prose correctly lands here as copy rather than
  // being silently excluded. Kept with this reason, per the ticket's documented categories.
  'frontend/src/config/utilityDemoScenarios.ts': 1,
  'frontend/src/pages/AIArchitectLandingPage.tsx': 11,
  'frontend/src/pages/AIPilotVerticalPage.tsx': 1,
  'frontend/src/pages/AIWorkforceDesignerPage.tsx': 4,
  'frontend/src/pages/AIXceleratorLandingPage.tsx': 1,
  'frontend/src/pages/AdvisoryPage.tsx': 8,
  'frontend/src/pages/AgencyPartnerPage.tsx': 2,
  'frontend/src/pages/ContactPage.tsx': 9,
  'frontend/src/pages/DemoDayPage.tsx': 6,
  // 'frontend/src/pages/EnrollPage.tsx' was 9 until 2026-10-13. It is CLEAN now and the entry
  // is deleted, as a zeroed entry must be. It mattered more than its count: it is the public
  // $0-signup page, and its 9 included the <h1> "Start for free" and the submit button.
  'frontend/src/pages/ExecutiveROICalculatorPage.tsx': 3,
  'frontend/src/pages/HomePage.tsx': 23,
  'frontend/src/pages/InstructorPage.tsx': 4,
  'frontend/src/pages/LeaderboardPage.tsx': 2,
  'frontend/src/pages/PilotAITeamPage.tsx': 6,
  'frontend/src/pages/PilotExclusivePage.tsx': 4,
  'frontend/src/pages/PilotZeroRiskPage.tsx': 1,
  'frontend/src/pages/PricingPage.tsx': 25,
  'frontend/src/pages/ProgramPage.tsx': 7,
  'frontend/src/pages/SponsorChallengePage.tsx': 12,
  'frontend/src/pages/SponsorshipPage.tsx': 6,
  'frontend/src/pages/UtilityCoopLandingPage.tsx': 2,
  'frontend/src/pages/UtilityIOULandingPage.tsx': 2,
  'frontend/src/pages/admin/AdminCommunityRolesPage.tsx': 5,
  'frontend/src/pages/admin/HandoffDetailPage.tsx': 1,
  /*
   * D4 (P4-01) Studio setup. The access_mode ENUM VALUE, rendered as one of four options an
   * operator chooses between. It is the name of a column value, not an offer - the sentence
   * beside it reads "Anyone admitted to the portal can watch the whole class", which is a
   * description of a permission and makes no claim about price. Renaming it is a schema change,
   * not a copy fix; the same value is baselined on the backend in ensureBroadcastSchema,
   * broadcastEntitlement and BroadcastOccurrence for exactly this reason.
   */
  'frontend/src/pages/admin/live/StudioSetupPage.tsx': 1,
  'frontend/src/pages/admin/marketing/composer/ComposerSetup.tsx': 1,
  'frontend/src/pages/admin/orchestration/FeedControlTab.tsx': 2,
  'frontend/src/pages/admin/orchestration/TimelineEditorTab.tsx': 2,
  'frontend/src/pages/admin/orchestration/studio/studioKit.tsx': 1,
  'frontend/src/pages/portal/certprep/CertPrepPage.tsx': 1,
  'frontend/src/pages/portal/community/CommunityPage.tsx': 1,
  'frontend/src/pages/portal/path/PathPage.tsx': 1,
  'frontend/src/pages/portal/points/LevelJourney.tsx': 1,
  'frontend/src/pages/portal/projects/WorkspaceRepoPanel.tsx': 1,
  'frontend/src/pages/portal/projects/demoPrepGuide.ts': 1,
  'frontend/src/pages/portal/runtime/runtimeKit.tsx': 1,
  'frontend/src/pages/publicV2/SignupV2.tsx': 3,
  'frontend/src/pages/publicV2/tryV6/freeWorkspaceCopy.ts': 6, // 2026-12-30 (WS2.6): /free-workspace's copy moved here from TryV2.tsx (9, entry deleted); the route is literally /free-workspace
};

/**
 * The sum the baseline asserts, kept beside it so a careless edit to the table is visible.
 *
 * 287 when first measured on 2026-10-06; **278** since 2026-10-13, when EnrollPage.tsx went to
 * zero; **272** since 2026-10-28, when ArchitectTimeMachine.tsx went to zero (its `.am-free` CSS class
 * was renamed `.am-input`); **270** since 2026-10-29 (C91), when the Explorer banner left TodayShell.tsx for
 * ExplorerPreviewBanner.tsx and its "Free AI Preview" / "learning AI for free" became "no card needed"; **264** since
 * 2026-10-30 (C95), when TodayShell.tsx and ClassroomPage.tsx went to zero (every Explorer-facing line now says
 * "AI Preview" / "no card needed").
 *
 * **285 since 2026-11-02 (C5.12), and this one went UP. Read why before concluding the ratchet
 * was defeated.** Not one line of copy was added. `BASELINE_SCOPE.roots` grew from two
 * directories to four, so 21 occurrences that were always in the tree became countable for the
 * first time — 9 of them in `config/v2Pricing.ts` alone, including the primary CTA label, which
 * is the single most-rendered instance of the word on the site. The breach did not grow; the
 * measurement stopped under-reporting it.
 *
 * **So the invariant is "may only go down AT A FIXED SCOPE", not "may only go down".** Those are
 * different claims, and conflating them has a specific cost: it makes widening scope look like a
 * regression, which is a reason not to widen it, which is how a lint quietly keeps reporting a
 * number better than the truth. Whenever `BASELINE_SCOPE.roots` changes, this total is re-based
 * and the entry says so. Within a scope it still only shrinks, and every per-file number is still
 * exact in both directions.
 *
 * **273 since 2026-11-10 (OH-3), when OpenHouseModal.tsx went to zero** and its entry was
 * deleted. It said it twice in its own defaults - the heading "Reserve Your Free Open House
 * Seat" and the subtitle "The Open House is free." - which is the modal the membership pages
 * open to take an Open House RSVP, so it was two of the most-read instances left. Now "Reserve
 * Your Open House Seat" and "costs nothing to attend". Same scope as 275; this is the ratchet
 * turning, not a re-base.
 */
export const FRONTEND_COPY_BASELINE_TOTAL = 225; // 2026-12-30 (WS2.6): -9 TryV2 (entry deleted; /free-workspace is Aleem's v6 page and its copy lives in tryV6/freeWorkspaceCopy.ts), +6 freeWorkspaceCopy (the SEO title and description, the crumb, the button label, two eyebrows: live's wording; the alt text of the retired banner screenshot and the duplicate hero eyebrow are gone). 2026-12-30 (WS2.4): -1 HeroPricingV8 (deleted; /pricing is Aleem's v6 page), -1 PricingV2 (its account button label is read from v2Pricing.ts, which still counts it; entries deleted). 2026-11-17: -8 CompanyPage (the signed-in company page says "free" nowhere, entry deleted). 2026-11-17: -18 ManagementPreviewPage (W21: /try in Enterprise branding says "free" nowhere, entry deleted). 2026-11-16: -1 v2ServicePages (Train's FAQ, which the model does not have); -1 HeroV8 (the proof row went with the rebuilt hero); -1 PublicHeaderV2 ("Start Free" left the nav bar, entry deleted); -2 HomeV2 (the model's closing band replaced "Start free..." and "Open the Free Company Workspace", entry deleted)

/**
 * The scope the baseline was measured over. Anything outside it is NOT covered, and the
 * exclusions are stated here rather than buried in a walk function so the hole is on the record:
 *
 *   - `.ts` and `.tsx` only. A `.css` file can render copy through `content:`, and none of the
 *     11 occurrences in frontend CSS today is one - all 11 sit in CSS comments, checked on
 *     2026-10-06. If that changes, this scope has to grow.
 *   - Test files are out. They assert ABOUT copy ("expect(text).toContain('Free')"), so the
 *     word appearing in them is evidence, not advertising.
 *   - `frontend/src/pages` and `frontend/src/components` only. Other trees under
 *     `frontend/src` were not measured and are not claimed.
 */
export const BASELINE_SCOPE = {
  /**
   * `config` and `constants` were added by C5.12, and the reason is worth keeping. The lint
   * covered `pages` and `components` only, which meant the single most-rendered instance of
   * the word on the entire site — the primary CTA label — was invisible to the thing that
   * counts it, along with every CTA label and tier name in `config/v2Pricing.ts`. A lint that
   * cannot see the worst instance reports a number better than the truth, which is worse than
   * reporting nothing because of the confidence it earns.
   *
   * Adding them is safe against machinery: the rule matches on word boundaries, so the
   * `Object.freeze` calls that fill `config/` do not match, and `frontendCopyLint.test.ts`
   * holds a NEGATIVE CONTROL for exactly that.
   */
  roots: [
    'frontend/src/pages',
    'frontend/src/components',
    'frontend/src/config',
    'frontend/src/constants',
  ],
  extensions: ['.ts', '.tsx'],
  excludeDirectories: ['__tests__', 'testEnv'],
  excludeFilePatterns: ['.test.ts', '.test.tsx', '.spec.ts', '.spec.tsx', '.d.ts'],
} as const;

/**
 * Is this repo-relative path (forward slashes) inside the measured scope?
 *
 * THE SINGLE AUTHORITY on scope, deliberately. The lint's directory walk asks this and nothing
 * else, so there is one place where the question is answered and one place to test. The earlier
 * shape - a walk that pruned directories itself and separately filtered file names - had two
 * answers to one question, and an attempt to break the directory rule left the suite GREEN:
 * every file inside a frontend `__tests__` directory today also ends in `.test.tsx`, so the
 * file-name rule was quietly doing all the work and the directory rule was excluding nothing.
 * It is kept because `__tests__/helpers.ts` is a perfectly ordinary file to add tomorrow, and
 * it is now asserted directly rather than inferred from a tree that happens not to contain one.
 */
export function isInScope(relativePath: string): boolean {
  if (!BASELINE_SCOPE.roots.some((r) => relativePath.startsWith(`${r}/`))) return false;
  const segments = relativePath.split('/');
  const name = segments[segments.length - 1];
  if (segments.slice(0, -1).some((s) => (BASELINE_SCOPE.excludeDirectories as readonly string[]).includes(s))) return false;
  if (BASELINE_SCOPE.excludeFilePatterns.some((p) => name.endsWith(p))) return false;
  return BASELINE_SCOPE.extensions.some((e) => name.endsWith(e));
}
