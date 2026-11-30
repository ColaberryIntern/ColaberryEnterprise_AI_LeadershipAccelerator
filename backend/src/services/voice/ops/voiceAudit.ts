/**
 * One audit row in the platform's audit_logs table for a Voice Studio action (AB2.2 numbers, AB2.3
 * transcript views and hang-ups). Pass the transaction when the audit must commit with the change it
 * describes. Values carry references only (ids, number references, last 4 digits), never a phone
 * number or transcript text. The acting admin's id goes in admin_user_id when it is a UUID, and always
 * in new_values.actor.
 */
import type { Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VoiceAuditEntity = 'voice_number' | 'voice_call' | 'voice_knowledge' | 'voice_tool' | 'voice_hook';

export async function voiceAudit(entry: { actor: string; action: string; entity: VoiceAuditEntity; id: string; oldValues?: unknown; newValues?: object }, transaction?: Transaction): Promise<void> {
  await sequelize.query(
    `INSERT INTO audit_logs (id, admin_user_id, action, entity_type, entity_id, old_values, new_values, created_at)
     VALUES (gen_random_uuid(), :admin, :action, :entity, :id, CAST(:old AS jsonb), CAST(:new AS jsonb), NOW())`,
    { replacements: { admin: UUID.test(entry.actor) ? entry.actor : null, action: entry.action, entity: entry.entity, id: entry.id,
      old: JSON.stringify(entry.oldValues ?? null), new: JSON.stringify({ ...(entry.newValues ?? {}), actor: entry.actor }) }, transaction });
}
