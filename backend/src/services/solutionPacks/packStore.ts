import { UniqueConstraintError } from 'sequelize';
import { SolutionPack } from '../../models/solutionPackModel';
import { SOLUTION_PACK, type SolutionPackInput, type SolutionPackRow } from './packSchema';

/**
 * Data access for solution_packs (SP1.1). The rules live in packService.ts and are tested against an in-memory store
 * (same unique key); this file only reads and writes. slug, industry and status are columns (they are filtered on);
 * the rest of the record is the `content` JSONB.
 *
 * Every row read is parsed back through SOLUTION_PACK, so a row edited by hand into a bad shape is a loud
 * ContractViolation (the route logs it and answers 500), never a half-rendered page or a prompt with holes in it.
 * insert() reports the slug's unique violation as { conflict: 'slug' } instead of throwing.
 */
export interface PackStore {
  findBySlug(slug: string): Promise<SolutionPackRow | null>;
  findById(id: string): Promise<SolutionPackRow | null>;
  list(): Promise<SolutionPackRow[]>;
  insert(pack: SolutionPackInput): Promise<{ row: SolutionPackRow } | { conflict: 'slug' }>;
  /** Replace every field of the pack with this slug; null when there is none. */
  update(slug: string, pack: SolutionPackInput): Promise<SolutionPackRow | null>;
}

export class StoredPackInvalid extends Error {
  readonly errorClass = 'ContractViolation';
  constructor(slug: string, issues: string) {
    super(`stored solution pack ${slug} no longer matches the contract: ${issues}`);
    this.name = 'ContractViolation';
  }
}

/** The columns a record is stored as. */
export function columnsOf(pack: SolutionPackInput): { slug: string; industry: string; status: string; content: Record<string, unknown> } {
  const { slug, industry, status, ...content } = pack;
  return { slug, industry, status, content };
}

export function rowFrom(m: SolutionPack | null): SolutionPackRow | null {
  if (!m) return null;
  const plain = m.get({ plain: true }) as { id: string; slug: string; industry: string; status: string; content: unknown; created_at: Date; updated_at: Date };
  const content = plain.content && typeof plain.content === 'object' ? plain.content as Record<string, unknown> : {};
  const parsed = SOLUTION_PACK.safeParse({ ...content, slug: plain.slug, industry: plain.industry, status: plain.status });
  if (!parsed.success) throw new StoredPackInvalid(plain.slug, parsed.error.issues.map((i) => i.path.join('.')).join(', '));
  return { ...parsed.data, id: String(plain.id), created_at: plain.created_at, updated_at: plain.updated_at };
}

export const sequelizePackStore: PackStore = {
  async findBySlug(slug) { return rowFrom(await SolutionPack.findOne({ where: { slug } })); },
  async findById(id) { return rowFrom(await SolutionPack.findByPk(id)); },
  async list() {
    const rows = await SolutionPack.findAll({ order: [['created_at', 'ASC']], limit: 200 });
    return rows.map((r) => rowFrom(r) as SolutionPackRow);
  },
  async insert(pack) {
    try {
      return { row: rowFrom(await SolutionPack.create(columnsOf(pack))) as SolutionPackRow };
    } catch (err: unknown) {
      if (err instanceof UniqueConstraintError) return { conflict: 'slug' };
      throw err;
    }
  },
  async update(slug, pack) {
    const [, rows] = await SolutionPack.update({ ...columnsOf(pack), updated_at: new Date() }, { where: { slug }, returning: true });
    return rows[0] ? rowFrom(rows[0]) : null;
  },
};
