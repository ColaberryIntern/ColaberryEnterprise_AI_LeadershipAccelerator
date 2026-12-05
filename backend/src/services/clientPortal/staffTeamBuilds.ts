/**
 * Staff side of a Guide client's team builds (EV1.3, Ali Q2 B): staff see every build and add or update one.
 * One upsert keyed on (company, builder, title), so updating the same build twice leaves one row.
 * Failure modes: bad input is a ZodError (400 at the route); a database error propagates to the route's handler.
 */
import { z } from 'zod';
import { sequelize } from '../../config/database';
import { ClientTeamBuild } from '../../models';
import { staffRead } from './clientPortalReads';
import { BUILD_STAGES, BUILD_ORDER, shapeTeamBuild, type TeamBuild } from './clientTeamBuilds';

export const teamBuildBody = z.object({
  builderName: z.string().trim().min(1).max(120),
  builderEmail: z.string().trim().email().max(254).nullable().optional(),
  title: z.string().trim().min(1).max(200),
  stage: z.enum(BUILD_STAGES),
  progress: z.number().int().min(0).max(100),
  lastUpdate: z.string().trim().max(500).nullable().optional(),
}).strict();
export type TeamBuildBody = z.infer<typeof teamBuildBody>;

/** The key that makes an upsert idempotent: the same builder and title is the same build. */
export const buildKey = (b: Pick<TeamBuildBody, 'builderName' | 'builderEmail' | 'title'>): string =>
  `${(b.builderEmail || b.builderName).trim().toLowerCase()}:${b.title.trim().toLowerCase()}`.slice(0, 64);

export async function staffTeamBuilds(orgId: string): Promise<{ builds: TeamBuild[] }> {
  return { builds: (await staffRead(ClientTeamBuild, orgId, {}, BUILD_ORDER)).map(shapeTeamBuild) };
}

export async function upsertTeamBuild(orgId: string, body: TeamBuildBody): Promise<{ ok: true }> {
  await sequelize.query(
    `INSERT INTO client_team_builds (org_id, client_visible, client_key, builder_name, builder_email, title, stage, progress, last_update)
     VALUES (:orgId, true, :key, :builderName, :builderEmail, :title, :stage, :progress, :lastUpdate)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO UPDATE SET
       builder_name = EXCLUDED.builder_name, builder_email = EXCLUDED.builder_email, title = EXCLUDED.title, stage = EXCLUDED.stage,
       progress = EXCLUDED.progress, last_update = EXCLUDED.last_update, client_visible = true, updated_at = NOW()`,
    { replacements: { orgId, key: buildKey(body), builderName: body.builderName, builderEmail: body.builderEmail ?? null, title: body.title, stage: body.stage, progress: body.progress, lastUpdate: body.lastUpdate ?? null } },
  );
  return { ok: true };
}
