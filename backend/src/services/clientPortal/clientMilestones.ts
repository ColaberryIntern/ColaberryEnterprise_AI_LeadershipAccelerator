/**
 * The client's Project screen (EP1.3): their dated milestone plan plus their Command Center and demo.
 * Reads only through the wall, so an internal (not client_visible) milestone never appears. The demo
 * card reuses the same degrade-to-unavailable lookup as Home.
 */
import type { Model } from 'sequelize';
import { ClientMilestone } from '../../models';
import { clientRead, companyName } from './clientPortalReads';
import { demoCard } from './clientHome';
import type { PortalClientDemo } from '../enterpriseIntake/enterpriseClientPortalDemo';

export interface ClientMilestoneView { id: string; title: string; dueOn: string | null; status: string; whatYouSee: string | null }
export interface ClientProject { company: string | null; milestones: ClientMilestoneView[]; demo: PortalClientDemo }

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientProject(orgId: string, now = new Date()): Promise<ClientProject> {
  const [company, rows, demo] = await Promise.all([
    companyName(orgId),
    clientRead(ClientMilestone, orgId, {}, { order: [['position', 'ASC'], ['due_on', 'ASC NULLS LAST'], ['created_at', 'ASC']] }),
    demoCard(orgId, now),
  ]);
  return {
    company,
    milestones: rows.map((m) => ({ id: v(m, 'id'), title: v(m, 'title'), dueOn: v(m, 'due_on'), status: v(m, 'status'), whatYouSee: v(m, 'what_you_see') })),
    demo,
  };
}
