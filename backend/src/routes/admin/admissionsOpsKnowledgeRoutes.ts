import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { centralDay } from '../../services/admissionsOps/alerts/alertEngine';
import { currentVersion, retrieve, type DocVersion } from '../../services/admissionsOps/knowledge/knowledgeRules';
import { DocumentInput, FindingInput, VersionConflict, addVersion, allVersions, listFindings, saveFinding, versionsOf } from '../../services/admissionsOps/knowledge/knowledgeStore';
import { mayEditTargets } from '../../services/admissionsOps/today/targets';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Knowledge (AO5.4), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /knowledge                      every document with its current approved version and its latest version, and
 *                                         the saved findings
 *   GET  /knowledge/search?q=            the current approved versions that match every word, cited, or "not known"
 *   GET  /knowledge/:docKey/versions     a document's full history, newest first
 *   POST /knowledge                      add a document or a new version (a person; approving or retiring is leadership's)
 *   POST /findings                       save a finding to a student (a person; the same finding twice keeps one)
 * The agent may read; it never adds or approves knowledge or saves findings here (403).
 */
const Version = z.object({ doc_key: z.string(), kind: z.string(), title: z.string(), area: z.string(), version: z.number().int(), effective_on: z.string(),
  status: z.string(), body: z.string(), channel: z.string().nullable(), created_by: z.string() });
const Finding = z.object({ id: z.string(), enterprise_ref: z.string(), subject_label: z.string(), conclusion: z.string(), open_questions: z.array(z.string()), created_by: z.string(), created_at: z.string() });
const Doc = z.object({ doc_key: z.string(), title: z.string(), kind: z.string(), area: z.string(), channel: z.string().nullable(),
  current: z.object({ version: z.number().int(), effective_on: z.string() }).nullable(), latest: z.object({ version: z.number().int(), status: z.string(), effective_on: z.string() }) });
const Overview = z.object({ today: z.string(), documents: z.array(Doc), findings: z.array(Finding) });
const Citation = z.object({ doc_key: z.string(), title: z.string(), kind: z.string(), area: z.string(), version: z.number().int(), effective_on: z.string(), excerpt: z.string() });
const SearchOut = z.union([z.object({ known: z.literal(true), matches: z.array(Citation) }), z.object({ known: z.literal(false), answer: z.literal('not known') })]);
const Q = z.object({ q: z.string().trim().min(1).max(200) }).strict();
const KeyParams = z.object({ docKey: z.string().regex(/^[a-z0-9-]{1,64}$/) });

function overview(all: DocVersion[], today: string) {
  const byKey = new Map<string, DocVersion[]>();
  for (const v of all) byKey.set(v.doc_key, [...(byKey.get(v.doc_key) ?? []), v]);
  return [...byKey.values()].map((vs) => {
    const latest = vs.reduce((a, b) => (b.version > a.version ? b : a));
    const cur = currentVersion(vs, today);
    return { doc_key: latest.doc_key, title: (cur ?? latest).title, kind: latest.kind, area: (cur ?? latest).area, channel: latest.channel,
      current: cur ? { version: cur.version, effective_on: cur.effective_on } : null, latest: { version: latest.version, status: latest.status, effective_on: latest.effective_on } };
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
}

export async function getKnowledge(_req: Request, res: Response): Promise<void> {
  try {
    const today = centralDay(new Date());
    const [all, findings] = await Promise.all([allVersions(), listFindings()]);
    sendValidated(res, Overview, { today, documents: overview(all, today), findings }, 'admissions_ops_knowledge');
  } catch (err) { logFailure('admissions_ops_knowledge_failed', err); res.status(500).json({ error: 'Knowledge did not load.' }); }
}

export async function getSearch(req: Request, res: Response): Promise<void> {
  const q = Q.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: 'Type what to look for (up to 200 characters).' }); return; }
  try { sendValidated(res, SearchOut, retrieve(await allVersions(), q.data.q, centralDay(new Date())), 'admissions_ops_knowledge_search'); }
  catch (err) { logFailure('admissions_ops_knowledge_search_failed', err); res.status(500).json({ error: 'The search did not finish.' }); }
}

export async function getVersions(req: Request, res: Response): Promise<void> {
  const p = KeyParams.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed document key.' }); return; }
  try {
    const versions = await versionsOf(p.data.docKey);
    if (!versions.length) { res.status(404).json({ error: 'No such document.' }); return; }
    sendValidated(res, z.object({ versions: z.array(Version) }), { versions }, 'admissions_ops_knowledge_versions');
  } catch (err) { logFailure('admissions_ops_knowledge_versions_failed', err); res.status(500).json({ error: 'The history did not load.' }); }
}

export async function postKnowledge(req: Request, res: Response): Promise<void> {
  const caller = callerOf(req);
  if (caller.actor === 'agent') { res.status(403).json({ error: 'Knowledge is added by a person.' }); return; }
  const b = DocumentInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid document.' }); return; }
  if ((b.data.status === 'approved' || b.data.status === 'retired') && !mayEditTargets(req.admin, caller.actor)) { res.status(403).json({ error: 'Only leadership approves or retires a version. Save it as a draft or for review.' }); return; }
  try { sendValidated(res, Version, await addVersion(b.data, caller.onBehalfOf), 'admissions_ops_knowledge_add'); }
  catch (err) {
    if (err instanceof VersionConflict) { res.status(409).json({ error: err.message }); return; }
    logFailure('admissions_ops_knowledge_add_failed', err); res.status(500).json({ error: 'The document was not saved.' });
  }
}

export async function postFinding(req: Request, res: Response): Promise<void> {
  const caller = callerOf(req);
  if (caller.actor === 'agent') { res.status(403).json({ error: 'A finding is saved by a person.' }); return; }
  const b = FindingInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid finding.' }); return; }
  try {
    const r = await saveFinding(b.data, caller.onBehalfOf);
    sendValidated(res, z.object({ id: z.string(), created: z.boolean() }), r, 'admissions_ops_finding_save');
  } catch (err) { logFailure('admissions_ops_finding_save_failed', err); res.status(500).json({ error: 'The finding was not saved.' }); }
}

const router = Router();
const guard = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/knowledge', guard, getKnowledge);
router.get('/api/admin/admissions-ops/knowledge/search', guard, getSearch);
router.get('/api/admin/admissions-ops/knowledge/:docKey/versions', guard, getVersions);
router.post('/api/admin/admissions-ops/knowledge', guard, postKnowledge);
router.post('/api/admin/admissions-ops/findings', guard, postFinding);

export default router;
