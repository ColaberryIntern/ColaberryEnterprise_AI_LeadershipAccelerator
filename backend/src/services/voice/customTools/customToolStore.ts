/**
 * AB3.1: storage for custom tools (voice_custom_tools). Each tool belongs to ONE agent (profile). The signing
 * secret is generated here, returned ONCE by create() so the endpoint owner can verify signatures, and never
 * selected by list(); only forVersion() (the call path) reads it. Every change is audited (entity voice_tool)
 * in the same transaction; audit rows never hold the secret.
 */
import { randomBytes } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { voiceAudit } from '../ops/voiceAudit';
import type { CustomToolInput } from './customToolDef';
import type { StoredCustomTool } from './customToolRuntime';

export interface CustomToolRow { id: string; profile_id: string; name: string; description: string; input_schema: unknown; endpoint_url: string; timeout_ms: number; mode: string; status: string; updated_at: string }

const T = LEGACY_TENANT_ID;
const LIST_COLUMNS = 'id, profile_id, name, description, input_schema, endpoint_url, timeout_ms, mode, status, updated_at'; // never signing_secret

export const customToolStore = {
  list: (profileId: string) => sequelize.query<CustomToolRow>(
    `SELECT ${LIST_COLUMNS} FROM voice_custom_tools WHERE tenant_id = :t AND profile_id = :p ORDER BY name`, { replacements: { t: T, p: profileId }, type: QueryTypes.SELECT }),

  create: (profileId: string, d: CustomToolInput, actor: string) => sequelize.transaction(async (t) => {
    const secret = randomBytes(32).toString('hex');
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO voice_custom_tools (tenant_id, profile_id, name, description, input_schema, endpoint_url, timeout_ms, mode, signing_secret, created_by)
       VALUES (:t, :p, :n, :d, CAST(:s AS jsonb), :u, :ms, :m, :secret, :a) ON CONFLICT (profile_id, name) DO NOTHING RETURNING id`,
      { replacements: { t: T, p: profileId, n: d.name, d: d.description, s: JSON.stringify(d.inputSchema), u: d.endpointUrl, ms: d.timeoutMs, m: d.mode, secret, a: actor }, type: QueryTypes.SELECT, transaction: t });
    if (!rows[0]) return { created: false as const };
    await voiceAudit({ actor, action: 'voice_tool_created', entity: 'voice_tool', id: rows[0].id, newValues: { profileId, name: d.name, host: new URL(d.endpointUrl).hostname, mode: d.mode } }, t);
    return { created: true as const, id: rows[0].id, signingSecret: secret };
  }),

  setStatus: (profileId: string, id: string, status: 'active' | 'disabled', actor: string) => sequelize.transaction(async (t) => {
    const rows = await sequelize.query<{ id: string }>('UPDATE voice_custom_tools SET status = :s, updated_at = NOW() WHERE tenant_id = :t AND profile_id = :p AND id = :id RETURNING id',
      { replacements: { t: T, p: profileId, id, s: status }, type: QueryTypes.SELECT, transaction: t });
    if (rows.length !== 1) return false;
    await voiceAudit({ actor, action: status === 'disabled' ? 'voice_tool_disabled' : 'voice_tool_enabled', entity: 'voice_tool', id }, t);
    return true;
  }),

  /**
   * The call path: active tools of the EXACT agent (profile) that owns this version, secret included (never returned
   * by any route). By profile, not agent key: two profiles may share a key in different directions (AB3.1 attempt 2).
   */
  forVersion: (versionId: string) => sequelize.query<StoredCustomTool>(
    `SELECT c.id, c.name, c.description, c.input_schema, c.endpoint_url, c.timeout_ms, c.mode, c.signing_secret
       FROM voice_custom_tools c JOIN voice_agent_versions v ON v.profile_id = c.profile_id
      WHERE c.tenant_id = :t AND v.id = :v AND c.status = 'active' ORDER BY c.name`, { replacements: { t: T, v: versionId }, type: QueryTypes.SELECT }),
};
