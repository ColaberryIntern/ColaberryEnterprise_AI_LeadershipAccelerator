import { Op, literal, type WhereOptions } from 'sequelize';
import { UNGROUPED_KEY, sourcesForGroup, allKnownSources, isGroupLive } from './leadSourceGroups';
import { leadIdsMetThroughVisitsSql } from '../synapseConnect/fieldSourceSlug';

/**
 * The Leads page filter set and its Sequelize `where`, shared by the leads table and the CSV export.
 * Moved out of services/leadService.ts (over the 500-line ceiling) in SC2.5; leadService re-exports both names,
 * so every existing import keeps working.
 */

/**
 * Filters shared by the Leads table and the CSV export.
 *
 * Split out from ListLeadsParams so the two paths cannot drift again: before
 * 2026-08-25 the export ignored every filter and dumped the whole table, because
 * it had no params argument at all and the controller read none.
 */
export interface LeadFilterParams {
  status?: string;
  search?: string;
  source?: string;
  /**
   * Website filter: one or more `leadSourceGroups` keys, comma-separated.
   * Distinct from `source`, which (confusingly, for historical reasons) filters
   * `form_type`. This one filters the real origin.
   *
   * The controller resolves this before calling: an explicit request parameter
   * wins, then the caller's saved+locked preference, then the role default
   * (sales opens on enterprise sources only). See leadViewPreferenceService.
   */
  website?: string;
  /**
   * SC2.3: one Synapse Connect field source by slug (where Ali met them). Matches a lead
   * the card created there (`source = 'synapse_connect' AND utm_campaign = slug`) OR a lead
   * linked to a card visit there (connect_sessions.lead_id: someone who was already a lead),
   * ANDed with every other filter. An unknown or malformed slug matches nothing.
   */
  field_source?: string;
  /**
   * Declared rather than read through `as any`, which is how it used to be
   * accessed here. An undeclared field silently disappears the moment another
   * caller spreads a typed object into this one.
   */
  temperature?: string;
  scoreMin?: number;
  scoreMax?: number;
  dateFrom?: string;
  dateTo?: string;
}

/**
 * Translates the Leads-page filter set into a Sequelize `where`.
 *
 * Exported so `listLeads` and `generateLeadCsv` share one definition. They used
 * to disagree completely: the table filtered and the export did not, so "Export
 * CSV" on a filtered view handed back all ~24k rows (reported by Kes,
 * 2026-08-25). Any new filter added here reaches both surfaces at once.
 */
export function buildLeadWhere(params: LeadFilterParams): any {
  const where: any = {};

  if (params.status) {
    where.status = params.status;
  }

  if (params.source === 'sponsorship_pipeline') {
    where.sponsorship_kit_requested = true;
  } else if (params.source) {
    where.form_type = params.source;
  }

  // Website filter. Each key expands to the raw `source` values it covers;
  // 'other' is the complement of everything we know about, so it cannot be an
  // IN list. An unknown key yields an empty list and therefore matches nothing,
  // which is the safe direction for a bad query string. A group whose release
  // flag is off (Synapse Connect with ENABLE_SYNAPSE_CONNECT off) is treated the
  // same way, so a typed-in ?website=synapse_connect filters nothing in.
  if (params.website) {
    const keys = params.website.split(',').map((k) => k.trim()).filter(Boolean);
    const inList: string[] = [];
    let includeUngrouped = false;

    for (const key of keys) {
      if (key === UNGROUPED_KEY) { includeUngrouped = true; continue; }
      if (!isGroupLive(key)) continue;
      inList.push(...(sourcesForGroup(key) ?? []));
    }

    const clauses: any[] = [];
    if (inList.length) clauses.push({ source: { [Op.in]: inList } });
    if (includeUngrouped) {
      clauses.push({
        [Op.or]: [
          { source: null },
          { source: { [Op.notIn]: allKnownSources() } },
        ],
      });
    }

    if (!clauses.length) {
      // Every key was unrecognised — match nothing rather than everything.
      where.id = { [Op.is]: null };
    } else if (clauses.length === 1) {
      Object.assign(where, clauses[0]);
    } else {
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: clauses }];
    }
  }

  if (params.field_source) {
    where[Op.and] = [...(where[Op.and] || []), fieldSourceClause(params.field_source)];
  }

  if (params.scoreMin !== undefined || params.scoreMax !== undefined) {
    where.lead_score = {};
    if (params.scoreMin !== undefined) {
      where.lead_score[Op.gte] = params.scoreMin;
    }
    if (params.scoreMax !== undefined) {
      where.lead_score[Op.lte] = params.scoreMax;
    }
  }

  if (params.dateFrom || params.dateTo) {
    where.created_at = {};
    if (params.dateFrom) {
      where.created_at[Op.gte] = new Date(params.dateFrom);
    }
    if (params.dateTo) {
      where.created_at[Op.lte] = new Date(params.dateTo + 'T23:59:59.999Z');
    }
  }

  if (params.temperature) {
    where.lead_temperature = params.temperature;
  }

  if (params.search) {
    where[Op.or] = [
      { name: { [Op.iLike]: `%${params.search}%` } },
      { email: { [Op.iLike]: `%${params.search}%` } },
      { company: { [Op.iLike]: `%${params.search}%` } },
    ];
  }

  return where;
}

/**
 * Where Ali met them (Synapse Connect): created by the card under this field source, or linked to a card visit under
 * it. The second arm is what shows a person who was already a lead under the event where Ali met them.
 */
function fieldSourceClause(slug: string): WhereOptions {
  const visits = leadIdsMetThroughVisitsSql(slug);
  if (!visits) return { id: { [Op.is]: null } };
  return {
    [Op.or]: [
      { [Op.and]: [{ source: 'synapse_connect' }, { utm_campaign: slug }] },
      { id: { [Op.in]: literal(visits) } },
    ],
  };
}
