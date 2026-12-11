import SystemSetting from '../models/SystemSetting';
import { logEvent } from './ledgerService';

const DEFAULTS: Record<string, any> = {
  high_intent_threshold: 60,
  follow_up_enabled: true,
  sequence_send_hour: 9,
  max_daily_emails: 50,
  price_per_enrollment: 4500,
  enable_voice_calls: false,
  enable_auto_email: true,
  // Email (SMTP / Mandrill) configuration
  smtp_host: 'smtp.mandrillapp.com',
  smtp_port: 587,
  smtp_user: '',
  smtp_pass: '',
  email_from: 'ali@colaberry.com',
  email_from_name: 'Colaberry Enterprise AI',
  admin_notification_emails: '', // comma-separated list; falls back to email_from
  cognitive_incident_notification_emails: '', // comma-separated list; falls back to email_from
  // Voice (Synthflow) configuration
  synthflow_api_key: '',
  synthflow_welcome_agent_id: '',
  synthflow_interest_agent_id: '',
  // SMS configuration (placeholder — plug in Twilio / other provider)
  sms_provider: 'none',
  sms_from_number: '',
  sms_api_key: '',
  // Test Mode — redirect all communications to test addresses
  test_mode_enabled: false,
  test_email: '',
  test_phone: '',
  // AI Configuration
  ai_model: 'gpt-4o-mini',
  ai_max_tokens: 1024,
  ai_system_prompt_default: 'You are a professional outreach specialist for Colaberry Enterprise AI Division. You write personalized, consultative messages that feel like 1:1 conversations, not marketing templates. You reference the lead\'s specific context naturally. You never sound like a mass email.',
  // Email Digest
  digest_enabled: false,
  digest_frequency: 'daily',     // 'daily' | 'weekly'
  digest_send_hour: 7,           // 0-23, hour in server timezone
  digest_send_day: 1,            // 0=Sun, 1=Mon, ..., 6=Sat (for weekly)
  // AI Workstation (global prompt for all implementation tasks)
  workstation_prompt: '',
  workstation_test_mode: false,
  // AI Visibility & Behavior
  ai_cory_visibility: 'super_admin_only',   // 'super_admin_only' | 'all_admins' | 'disabled'
  ai_maya_auto_popup: false,
  ai_maya_visitor_delay_seconds: 3,
  // GoHighLevel CRM
  ghl_enabled: false,
  // OH1l: one note on the GHL contact per Maya email sent, reply received and call finished.
  // OFF by default: while false, ghlMirrorService makes no GHL call at all.
  ghl_mirror_enabled: false,
  ghl_api_key: '',
  ghl_location_id: 'JFWwp8q7l6T12NWTIOKG',
  // Group key -> GHL sub-account. Open-house, training-site and alumni leads belong in the
  // School of Data Analytics account, NOT the default (Agent Cory AI) that every other source
  // uses. Their key is ghl_api_key_school_of_data_analytics.
  //
  // That key USED to be unset, and the note here used to say those leads were withheld from GHL
  // until it was provisioned. It has been provisioned: read on 2026-12-11 it is present in
  // production, and links for this account resolve. Nothing is withheld on its behalf any more.
  //
  // WHY `alumni` IS IN THIS MAP even though it changes nothing today. The production row has
  // carried it since 2026-12-08 and a row always overrides this map, so adding it here moved no
  // lead. It is here because DEFAULTS is what answers if that row is ever deleted, and without
  // this line the answer is the default account. Agent Cory AI is an outbound dialer, and the
  // alumni group is where every training alum lands: 5,481 of them already have a contact there,
  // and routing the rest into a dialer by silent fallback is the single outcome this map exists
  // to prevent. A default that disagrees with the live row is a trapdoor, not a spare tyre.
  //
  // NOT every account named by a route has a location configured: `cora` has none, so the 2,088
  // leads routed to it resolve to no link at all. Pre-existing, tracked separately on BC
  // 10598417100, and deliberately not papered over here.
  //
  // See services/leads/ghlAccountRouting.ts.
  ghl_account_routes: {
    open_house: 'school_of_data_analytics',
    training_colaberry: 'school_of_data_analytics',
    alumni: 'school_of_data_analytics',
  },
  ghl_api_key_school_of_data_analytics: '',
  /**
   * API v2 credentials. A credential is now a TOKEN AND A LOCATION.
   *
   * GHL retired API v1 (sunset 2026-12-31; the host stopped answering 2026-12-06). v2
   * authenticates with a Private Integration Token, which unlike a v1 key is NOT a JWT and
   * declares no sub-account, so every v2 contact request needs the location supplied by us.
   *
   * The token must be created by a human in each GHL sub-account, with scopes
   * `contacts.readonly`, `contacts.write`, `locations/customFields.readonly` and
   * `opportunities.readonly`. Claude does not mint production secrets.
   *
   * The LOCATION may be left empty: it falls back to the location the legacy `ghl_api_key_*`
   * JWT declares, which we still hold for every provisioned account. That is why provisioning
   * is one value to paste. See services/ghl/ghlCredentials.ts.
   *
   * Empty token = that account is not provisioned = its leads are WITHHELD rather than written
   * to the wrong CRM. That is the same fail-closed rule the routing layer has always followed.
   */
  ghl_v2_token: '',
  ghl_v2_location: '',
  ghl_v2_token_school_of_data_analytics: '',
  ghl_v2_location_school_of_data_analytics: '',
  /**
   * The v2 API version header, which v2 requires on every request.
   *
   * GHL's own docs disagree: the Private Integration Token page's examples send
   * `2021-07-28`, every per-endpoint reference page says `v3`. Probed against the live host
   * with no credential on 2026-12-07, both are accepted and a bogus value is rejected with
   * 400, so the header is validated rather than ignored. The default is `v3` because the
   * request and response shapes we are coded against came from those endpoint pages.
   *
   * It is a setting so that a shape mismatch found in a smoke test can be corrected without a
   * redeploy. See services/ghl/ghlV2Transport.ts.
   */
  ghl_v2_version: 'v3',
  /**
   * Brand SLUG -> GHL sub-account, and it WINS over `ghl_account_routes` above.
   *
   * Why a second map rather than fixing the first: `ghl_account_routes` is keyed on the lead's
   * source GROUP, which `leads/leadSourceGroups.ts` states in its own header is "a presentation
   * grouping, NOT an access boundary". Measured in production on 2026-12-07, source does not
   * determine brand: `website` and `open_house` each carry two brands, and the 21,528
   * `ccpp_winback`/`ccpp_alumni` leads are training-audience people routing to Agent Cory AI,
   * the B2B dialer, with 5,481 already sitting there.
   *
   * Brand comes from `lead_tenant_contexts`, which already is the brand model. Slugs come from
   * the `brands` table.
   *
   * EMPTY BY DEFAULT ON PURPOSE. With no entries the brand lookup is skipped entirely and
   * routing behaves exactly as it did before this layer existed, which is what makes it
   * reversible. Filling it in is how several B2B brands come to share Agent Cory AI while
   * Colaberry Training stays in its own account. A brand NOT named here falls through to the
   * source map. See services/leads/ghlAccountRouting.ts.
   */
  ghl_brand_routes: {},
  // Consent gate (TBI P0-3): 'off' | 'shadow' | 'enforce'. Default shadow = evaluate + log every
  // outbound send's consent verdict but NEVER block, until Ali flips it to 'enforce'.
  consent_enforcement: 'shadow',
  // ABAC agent-authorization gate (TBI P2-1): 'off' | 'shadow' | 'enforce'. Default shadow =
  // evaluate + log every agent action's authorization verdict but NEVER block, until flipped on.
  abac_enforcement: 'shadow',
  // OH1h: Maya answers replies to her campaign emails. OFF = every answer is a DRAFT in the review queue
  // (maya_outbound_approvals) and leaves only when a person approves it. ON = the draft is delivered at once
  // through the same delivery path (still consent-checked, never for Explorers). Only Ali flips this.
  maya_email_autoreply_enabled: false,
  // OH1o: Explorer Growth drafts that pass every screen go to the Outbound approvals queue
  // (maya_outbound_approvals), and leave ONLY when a person approves that exact message. OFF = no
  // Explorer draft is queued at all (they stay shadow drafts). Never an auto-send. Only Ali flips this.
  explorer_growth_send_enabled: false,
  // OH1o: the brain's rules as data (explorerGrowth/brainRules.ts). Null = the code defaults.
  maya_brain_rules: null,
};

export async function getSetting(key: string): Promise<any> {
  const setting = await SystemSetting.findOne({ where: { key } });
  if (setting) return setting.value;
  return DEFAULTS[key] !== undefined ? DEFAULTS[key] : null;
}

/**
 * Several settings in ONE query, with exactly `getSetting`'s semantics for each key.
 *
 * WHY THIS EXISTS. `getSetting` is one `SELECT` per call and there is no cache anywhere in this
 * module, so resolving anything per row costs a query per row. The GoHighLevel contact link needs
 * a location per lead, and a 500-lead admin list was therefore 1,000 to 2,000 settings queries for
 * an answer that only ever has a handful of distinct values. This turns that into one.
 *
 * It is NOT `getAllSettings`. That one reads every row and REDACTS the v2 tokens, because its only
 * caller hands the result to an admin browser. This one is for server-side callers that know which
 * keys they want, and it returns values unredacted, exactly as `getSetting` already does for the
 * same keys one at a time. It therefore widens no exposure: anything reachable here was already
 * reachable through `getSetting`.
 *
 * MUST NOT be wired to a route. A route needs `getAllSettings`, whose redaction is the thing that
 * makes it safe to send outward.
 *
 * A key with no row falls back to `DEFAULTS`, and a key in neither is `null`, so the returned
 * object always has an entry for every key asked for. Duplicate keys are answered once. An empty
 * list makes no query at all.
 */
export async function getSettingsByKeys(keys: readonly string[]): Promise<Record<string, any>> {
  const wanted = [...new Set(keys)];
  const result: Record<string, any> = {};
  for (const key of wanted) result[key] = DEFAULTS[key] !== undefined ? DEFAULTS[key] : null;
  if (wanted.length === 0) return result;

  const rows = await SystemSetting.findAll({ where: { key: wanted } });
  for (const row of rows) result[row.key] = row.value;
  return result;
}

/**
 * When a setting was last written, or null if it has never been written.
 *
 * Added for test mode's expiry (services/email/testModeWindow.ts): a flag that
 * redirects live mail needs an age, and `setSetting` already maintains
 * `updated_at`, so the age is read from the row rather than from a second
 * setting someone would have to remember to keep in step with the first.
 *
 * A row that does not exist returns null, NOT the DEFAULTS fallback that
 * `getSetting` applies: a default has no timestamp, and inventing one would
 * make an unset flag look freshly set.
 */
export async function getSettingUpdatedAt(key: string): Promise<Date | null> {
  const setting = await SystemSetting.findOne({ where: { key } });
  return setting?.updated_at ?? null;
}

/**
 * Settings whose VALUE must never leave the server, and never be written to the ledger.
 *
 * Scoped deliberately to the v2 GHL tokens this migration introduces. `getAllSettings` is read
 * by exactly one caller, `controllers/adminSettingsController.ts`, which returns it to an admin
 * BROWSER, and `setSetting` writes every new value into the ledger in plain text. No UI field
 * reads these keys, so withholding them costs nothing and keeps a Private Integration Token out
 * of a browser payload and out of an audit log.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO. `ghl_api_key`, `smtp_pass`, `synthflow_api_key` and
 * `sms_api_key` have the same exposure and are NOT redacted here. The admin settings page
 * renders some of them, so masking them is a user-visible change to a screen Ali uses, and
 * changing a security posture is his call rather than a side effect of an API migration. It is
 * reported in the PR instead of being altered quietly. This guard exists so the migration does
 * not WIDEN an exposure it inherited.
 */
const SECRET_SETTING = /^ghl_v2_token(_|$)/;

/**
 * What a secret reads back as, instead of its value.
 *
 * It has to be a SENTINEL rather than an empty string, because an operator needs to tell "this
 * account is provisioned" from "this account is not", and that is the only thing about a token
 * the admin screen legitimately needs.
 */
export const SECRET_PLACEHOLDER = '__set__';

export function isSecretSettingKey(key: string): boolean {
  return SECRET_SETTING.test(key);
}

export async function getAllSettings(): Promise<Record<string, any>> {
  const settings = await SystemSetting.findAll();
  const result: Record<string, any> = { ...DEFAULTS };
  for (const s of settings) {
    result[s.key] = s.value;
  }
  // Report WHETHER a token is on file, never the token. An operator needs to know an account is
  // provisioned; the browser never needs the credential to tell them that.
  for (const key of Object.keys(result)) {
    if (isSecretSettingKey(key)) {
      result[key] = result[key] ? SECRET_PLACEHOLDER : '';
    }
  }
  return result;
}

export async function setSetting(key: string, value: any, adminId?: string): Promise<void> {
  /**
   * WRITING THE PLACEHOLDER BACK IS A NO-OP, AND THIS GUARD IS NOT OPTIONAL.
   *
   * `getAllSettings` reports a secret as `SECRET_PLACEHOLDER`, and the admin settings page
   * saves by PATCHing the WHOLE settings object it last loaded (`handleSave` in
   * AdminSettingsPage.tsx). So the first save after any unrelated change would have written
   * `'__set__'` over the real Private Integration Token and silently un-provisioned the
   * account, with the sync then withholding every lead for a reason nobody would connect to
   * having edited a different field.
   *
   * Treating the placeholder as "leave it alone" is what makes read-redaction safe to combine
   * with a save-everything form.
   */
  if (isSecretSettingKey(key) && value === SECRET_PLACEHOLDER) return;

  const existing = await SystemSetting.findOne({ where: { key } });

  // A secret's VALUE is never written to the ledger. The event still records that the key
  // changed and who changed it, which is what the audit trail is for.
  const secret = isSecretSettingKey(key);

  if (existing) {
    const oldValue = existing.value;
    await existing.update({ value, updated_by: adminId || null, updated_at: new Date() });
    await logEvent('setting_changed', adminId || 'system', 'setting', key, secret
      ? { old_value: oldValue ? '__redacted__' : '', new_value: value ? '__redacted__' : '' }
      : { old_value: oldValue, new_value: value });
  } else {
    await SystemSetting.create({
      key,
      value,
      updated_by: adminId || null,
    } as any);
    await logEvent('setting_created', adminId || 'system', 'setting', key,
      secret ? { value: value ? '__redacted__' : '' } : { value });
  }
}

export async function getTestOverrides(): Promise<{ enabled: boolean; email: string; phone: string }> {
  const enabled = await getSetting('test_mode_enabled');
  if (!enabled) return { enabled: false, email: '', phone: '' };
  return {
    enabled: true,
    email: (await getSetting('test_email')) || '',
    phone: (await getSetting('test_phone')) || '',
  };
}

export async function setMultipleSettings(
  updates: Record<string, any>,
  adminId?: string
): Promise<void> {
  for (const [key, value] of Object.entries(updates)) {
    await setSetting(key, value, adminId);
  }
}
