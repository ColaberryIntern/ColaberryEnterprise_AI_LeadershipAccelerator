import { Op, type WhereOptions } from 'sequelize';

/**
 * The content queue's "waiting on a person to post it" filter, shared by GET /api/admin/content-queue (the list, capped at
 * 100) and the AN3.1 Needs you counter (uncapped COUNT), so the two cannot drift. Moved here verbatim from
 * contentQueueRoutes.ts: ready or approved, and either a manual or human execution type or a platform staff post by hand.
 * `platform` narrows it the way the list's ?platform= filter does; absent or 'all' means every platform.
 */
export function contentQueueWhere(platform?: string): WhereOptions {
  const where: Record<string | symbol, unknown> = {
    post_status: { [Op.in]: ['ready_to_post', 'approved'] },
    [Op.or]: [
      { execution_type: 'manual_posting' },
      { execution_type: 'human_execution' },
      { platform: { [Op.in]: ['linkedin', 'medium'] } },
    ],
  };
  if (platform && platform !== 'all') where.platform = platform;
  return where as WhereOptions;
}
