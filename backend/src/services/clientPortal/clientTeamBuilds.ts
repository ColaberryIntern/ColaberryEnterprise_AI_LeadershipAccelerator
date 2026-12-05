/**
 * EV1.3 (Ali, 2026-12-04, Q2 B): a Guide client's own people build their AI solutions through Colaberry's SYNAPSE
 * program. The client sees who on their team is building, each build and how far along it is (staff keep the list:
 * staffTeamBuilds.ts). Client employees do not get SYNAPSE access in this build; this is the client's window onto it.
 *
 * Client read only, through the wall (clientRead: their company, client_visible rows only).
 */
import type { Model } from 'sequelize';
import { ClientTeamBuild } from '../../models';
import { clientRead } from './clientPortalReads';

export const BUILD_STAGES = ['planning', 'building', 'testing', 'live'] as const;

export interface TeamBuild {
  id: string; builderName: string; builderEmail: string | null; title: string;
  stage: (typeof BUILD_STAGES)[number]; progress: number; lastUpdate: string | null; updatedAt: string;
}

const v = (m: Model, k: string) => m.get(k) as never;
export const shapeTeamBuild = (m: Model): TeamBuild => ({
  id: v(m, 'id'), builderName: v(m, 'builder_name'), builderEmail: v(m, 'builder_email'), title: v(m, 'title'),
  stage: v(m, 'stage'), progress: Number(v(m, 'progress')), lastUpdate: v(m, 'last_update'), updatedAt: new Date(v(m, 'updated_at')).toISOString(),
});
export const BUILD_ORDER = { order: [['builder_name', 'ASC'], ['title', 'ASC']] as [string, string][] };

export async function clientTeamBuilds(orgId: string): Promise<{ builds: TeamBuild[] }> {
  return { builds: (await clientRead(ClientTeamBuild, orgId, {}, BUILD_ORDER)).map(shapeTeamBuild) };
}
