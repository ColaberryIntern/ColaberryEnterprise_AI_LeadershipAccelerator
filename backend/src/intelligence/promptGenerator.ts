/**
 * Prompt Generator — project-aware, Claude Code compatible prompts.
 *
 * Prompts are dynamically built from the project's own repo structure,
 * system prompt, and process metadata. No hardcoded file paths or
 * framework assumptions — the repo tree tells Claude where things live.
 */
import Capability from '../models/Capability';
import { analyzeProcessEvolution } from './agentEvolutionEngine';

export type PromptTarget = 'backend_improvement' | 'frontend_exposure' | 'agent_enhancement' | 'hitl_adjustment' | 'autonomy_upgrade' | 'monitoring_gap' | 'requirement_implementation' | 'add_database' | 'improve_reliability' | 'verify_requirements' | 'optimize_performance' | 'ui_fix' | 'ui_fix_bulk' | 'ui_advisor_step' | 'ui_fix_adaptive';

export interface GeneratedPrompt {
  target: PromptTarget;
  title: string;
  prompt_text: string;
  estimated_complexity: 'small' | 'medium' | 'large';
  affected_files: string[];
}

export interface ProjectContext {
  repoFileTree?: string[];
  systemPrompt?: string;
  repoUrl?: string;
  projectName?: string;
}

/**
 * Render a 0-1 rate as a percentage, or say plainly that there is no figure.
 *
 * These prompts are copied into Claude Code and acted on, so a fabricated
 * number does not stay inside this system: it becomes a premise in generated
 * code and in commit rationale. This previously read `(rate || 0) * 100`,
 * which turned "never assessed" into a confident "0%" - and because every
 * capability row in production is null, EVERY generated prompt asserted 0%.
 *
 * `== null` rather than falsy on purpose, so a genuine measured 0 renders 0%.
 */
export function ratePct(rate: number | null | undefined): string {
  return rate == null ? 'not assessed' : `${(rate * 100).toFixed(0)}%`;
}

function buildCodebaseSection(ctx: ProjectContext): string {
  if (!ctx.repoFileTree || ctx.repoFileTree.length === 0) {
    return '# CODEBASE\n\nNo repo file tree available. Study the codebase manually before making changes.\n';
  }
  const tree = ctx.repoFileTree;
  // Show top-level directories + key files for orientation
  const dirs = new Set<string>();
  const keyFiles: string[] = [];
  for (const f of tree) {
    const parts = f.split('/');
    if (parts.length >= 2) dirs.add(parts[0] + '/');
    const name = parts[parts.length - 1] || '';
    if (/^(package\.json|Dockerfile|docker-compose|\.env|README|CLAUDE\.md|Cargo\.toml|requirements\.txt|pyproject\.toml|go\.mod|Makefile)/i.test(name)) {
      keyFiles.push(f);
    }
  }
  // Summarize file counts per top-level dir
  const dirCounts: Record<string, number> = {};
  for (const f of tree) {
    const top = f.split('/')[0] + '/';
    dirCounts[top] = (dirCounts[top] || 0) + 1;
  }
  const dirSummary = Object.entries(dirCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([d, c]) => `  ${d} (${c} files)`)
    .join('\n');

  return `# CODEBASE STRUCTURE (${tree.length} files)\n\nTop-level directories:\n${dirSummary}\n\nKey files:\n${keyFiles.slice(0, 20).map(f => `  ${f}`).join('\n')}\n\nStudy the existing patterns, naming conventions, and framework choices before making changes. Follow what already exists.\n`;
}

function buildProjectSection(ctx: ProjectContext): string {
  const parts: string[] = [];
  if (ctx.projectName) parts.push(`Project: ${ctx.projectName}`);
  if (ctx.repoUrl) parts.push(`Repo: ${ctx.repoUrl}`);
  if (ctx.systemPrompt) parts.push(`\n## Project System Prompt\n\n${ctx.systemPrompt}`);
  return parts.length > 0 ? `# PROJECT CONTEXT\n\n${parts.join('\n')}\n` : '';
}

function buildPreamble(): string {
  return `You are operating in Claude Code PLAN MODE.\n\nDO NOT start coding immediately. Study the codebase first, then produce a detailed implementation plan.\n\n`;
}

function buildConstraints(): string {
  return `\n\n# CONSTRAINTS\n- Follow existing patterns in the codebase — do not introduce new frameworks or conventions\n- DO NOT break existing functionality\n- All changes must be additive\n- Match the language, style, and conventions already used in the repo\n- Study the codebase structure before proposing file paths\n`;
}

function buildValidation(processName: string): string {
  return `\n\n# VALIDATION REPORT (REQUIRED AT END)

**Before** writing the report, commit your work:

\`\`\`
git add -A
git commit -m "${processName}"
\`\`\`

Capture the commit SHA from the commit output (\`git rev-parse HEAD\`). Then output this EXACT format so the portal can sync the report against the actual repo state at that commit:

\`\`\`
VALIDATION REPORT

Commit: <full SHA you just committed>

Files Created:
- path/to/file1
- path/to/file2

Files Modified:
- path/to/file3

Routes:
- GET /api/...
- POST /api/...

Database:
- TableName (if any)

Status: COMPLETE
\`\`\`

The \`Commit:\` line is required — without it the portal can't reconcile your claims against the repo. If you couldn't commit (e.g. nothing changed), say \`Commit: none\` and explain why in the report body.

After the report, push:

\`\`\`
git push origin main
\`\`\`
`;
}

function describeExisting(backend: string[], frontend: string[], agents: string[]): string {
  const parts: string[] = [];
  if (backend.length > 0) parts.push(`Existing backend files: ${backend.slice(0, 10).join(', ')}`);
  if (frontend.length > 0) parts.push(`Existing frontend files: ${frontend.slice(0, 10).join(', ')}`);
  if (agents.length > 0) parts.push(`Existing agents: ${agents.slice(0, 10).join(', ')}`);
  return parts.length > 0 ? parts.join('\n') : 'No existing implementation files detected yet.';
}

export async function generateImprovementPrompt(
  processId: string,
  target: PromptTarget,
  extraContext?: any,
  projectContext?: ProjectContext,
): Promise<GeneratedPrompt> {
  const process = await Capability.findByPk(processId);
  if (!process) throw new Error('Process not found');

  const ctx = projectContext || {};
  const scores = process.strength_scores || {};
  const agents = process.linked_agents || [];
  const backend = process.linked_backend_services || [];
  const frontend = process.linked_frontend_components || [];
  const evolution = await analyzeProcessEvolution(processId);

  const preamble = buildPreamble();
  const codebase = buildCodebaseSection(ctx);
  const project = buildProjectSection(ctx);
  const constraints = buildConstraints();
  const validation = buildValidation(process.name);
  const existing = describeExisting(backend, frontend, agents);

  const generators: Record<PromptTarget, () => GeneratedPrompt> = {
    backend_improvement: () => ({
      target: 'backend_improvement',
      title: `Build backend for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nBuild the backend services and API routes for the "${process.name}" business process.\n\n# BUSINESS CONTEXT\n\n${process.description || 'No description available.'}\n\n# CURRENT STATE\n\n${existing}\nDeterminism: ${scores.determinism || 0}/10, Reliability: ${scores.reliability || 0}/10\nGaps: ${evolution.improvement_areas.slice(0, 5).join('; ') || 'None identified'}\n\n# WHAT TO BUILD\n\n1. Study the existing backend structure in the repo and follow its patterns\n2. Create a new service with core business logic for this process\n3. Create API routes following the existing routing pattern\n4. Create database model(s) if needed, following the existing ORM pattern\n5. Register routes in the appropriate router file\n6. Add structured logging for observability${constraints}${validation}`,
      estimated_complexity: 'medium',
      affected_files: [],
    }),

    frontend_exposure: () => ({
      target: 'frontend_exposure',
      title: `Build UI for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nCreate the frontend UI for the "${process.name}" business process.\n\n# BUSINESS CONTEXT\n\n${process.description || 'No description available.'}\n\n# CURRENT STATE\n\n${existing}\n\n# WHAT TO BUILD\n\n1. Study the existing frontend structure and component patterns\n2. Create a page component following the existing page pattern\n3. Add a route in the existing router configuration\n4. Add a navigation link if the app has a sidebar or nav\n5. Connect to the backend API using the existing API client pattern\n\n# UI GUIDELINES\n\n- Match the existing design system and component library used in the repo\n- Follow the existing layout patterns (sidebar, cards, tables, etc.)\n- Ensure responsive design${constraints}${validation}`,
      estimated_complexity: 'medium',
      affected_files: [],
    }),

    agent_enhancement: () => ({
      target: 'agent_enhancement',
      title: `Add AI agent for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nBuild an AI agent to automate the "${process.name}" business process.\n\n# BUSINESS CONTEXT\n\n${process.description || 'No description available.'}\n\n# CURRENT STATE\n\n${existing}\nAgent gaps: ${evolution.agent_recommendations.map(r => r.agent_name + ': ' + r.recommendations[0]).join('; ') || 'None identified'}\n\n# WHAT TO BUILD\n\n1. Study existing agent patterns in the repo (if any)\n2. Create an agent that automates the core logic of this process\n3. Register it in any existing agent registry or configuration\n4. Ensure it logs its activity for observability\n5. Implement error handling and retry logic\n6. Make operations idempotent (safe to rerun)${constraints}${validation}`,
      estimated_complexity: 'large',
      affected_files: [],
    }),

    hitl_adjustment: () => ({
      target: 'hitl_adjustment',
      title: `Adjust HITL controls for ${process.name}`,
      prompt_text: `${project}${codebase}# OBJECTIVE\n\nAdjust the Human-in-the-Loop controls for "${process.name}".\n\nCurrent HITL config: ${JSON.stringify(process.hitl_config || {})}\nCurrent autonomy level: ${process.autonomy_level}\nApproval dependency: ${ratePct(process.approval_dependency_pct)}\n\nRecommendations:\n- If approval rate is too high, consider raising auto-approve confidence threshold\n- If failure rate is high, add more checkpoints\n- Ensure external actions always require approval\n- If a figure above says "not assessed", do NOT treat it as zero or infer a direction from it`,
      estimated_complexity: 'small',
      affected_files: [],
    }),

    autonomy_upgrade: () => ({
      target: 'autonomy_upgrade',
      title: `Upgrade autonomy for ${process.name}`,
      prompt_text: `${project}${codebase}# OBJECTIVE\n\nUpgrade the autonomy level of "${process.name}" from ${process.autonomy_level}.\n\nCurrent metrics:\n- Success rate: ${ratePct(process.success_rate)}\n- Failure rate: ${ratePct(process.failure_rate)}\n- Confidence: ${ratePct(process.confidence_score)}\n\nIf a figure above says "not assessed", there is no measured run history for this capability. Do NOT treat it as zero, and do not claim an improvement you cannot measure.\n\nTo qualify for next level, improve:\n1. Success rate above threshold\n2. Better error handling to reduce failures\n3. Better monitoring to catch issues early\n4. Rollback capability for all agent actions`,
      estimated_complexity: 'medium',
      affected_files: [],
    }),

    monitoring_gap: () => ({
      target: 'monitoring_gap',
      title: `Close monitoring gaps for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nAdd monitoring and observability for "${process.name}".\n\nCurrent Observability score: ${scores.observability || 0}/100\n\nGaps:\n${evolution.missing_monitoring.map(m => `- ${m}`).join('\n')}\n\n# WHAT TO BUILD\n\n1. Study existing monitoring/logging patterns in the repo\n2. Add KPI tracking for this process\n3. Add anomaly detection or alerting if the repo has that pattern\n4. Ensure all actions are logged for audit\n5. Add health check or status endpoint if applicable${constraints}${validation}`,
      estimated_complexity: 'medium',
      affected_files: [],
    }),

    add_database: () => ({
      target: 'add_database' as PromptTarget,
      title: `Add database models for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nAdd database models and data layer for the "${process.name}" business process.\n\n# BUSINESS CONTEXT\n\n${process.description || 'No description available.'}\n\n# WHAT TO BUILD\n\n1. Study the existing ORM/database pattern in the repo\n2. Create model(s) following the existing pattern (primary keys, timestamps, associations)\n3. Add migration if the project uses migrations\n4. Register the model in the appropriate index or config file\n\n# DO NOT\n\n- Drop or recreate existing tables\n- Modify existing model files unless adding associations${constraints}${validation}`,
      estimated_complexity: 'medium' as const,
      affected_files: [],
    }),

    improve_reliability: () => ({
      target: 'improve_reliability' as PromptTarget,
      title: `Improve reliability for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nImprove reliability and error handling for the "${process.name}" business process.\n\n# CURRENT STATE\n\n${existing}\nReliability score: ${scores.reliability || 0}/10\n\n# WHAT TO IMPROVE\n\n1. Add error handling with meaningful error messages\n2. Add input validation at API boundaries\n3. Add retry logic for external calls\n4. Add proper HTTP status codes\n5. Add request/response logging\n6. Add database transactions where needed\n\n# DO NOT\n\n- Rebuild existing services from scratch\n- Change API contracts${constraints}${validation}`,
      estimated_complexity: 'medium' as const,
      affected_files: [],
    }),

    verify_requirements: () => ({
      target: 'verify_requirements' as PromptTarget,
      title: `Verify requirements for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nVerify that auto-matched requirements for "${process.name}" are actually implemented correctly.\n\n# CURRENT STATE\n\n${existing}\n\n# WHAT TO DO\n\n1. Review each auto-matched requirement\n2. Check if the matched file actually fulfills the requirement\n3. For verified matches, confirm the implementation is complete\n4. For gaps, identify what's missing and implement it\n5. Run any existing tests to validate\n\n# DO NOT\n\n- Skip verification — check each match manually\n- Create new infrastructure — only fill gaps in existing code${constraints}${validation}`,
      estimated_complexity: 'medium' as const,
      affected_files: [],
    }),

    optimize_performance: () => ({
      target: 'optimize_performance' as PromptTarget,
      title: `Optimize performance for ${process.name}`,
      prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nOptimize system performance for the "${process.name}" business process.\n\n# CURRENT STATE\n\n${existing}\nQuality: ${Object.entries(scores).map(([k, v]) => `${k}: ${v}`).join(', ') || 'Unknown'}\n\n# WHAT TO IMPROVE\n\n1. Database query optimization (indexes, eager loading)\n2. Caching where appropriate\n3. API response payload optimization\n4. Pagination for list endpoints\n5. Frontend bundle size review\n6. Performance monitoring\n\n# DO NOT\n\n- Premature optimization — measure first\n- Break existing functionality${constraints}${validation}`,
      estimated_complexity: 'medium' as const,
      affected_files: [],
    }),

    ui_advisor_step: () => {
      // Safety net only — the frontend short-circuits this target to switch
      // to the UI tab and call handleUIAnalyze for the specific step. If a
      // caller bypasses the frontend (curl, agent script), they get a
      // polite redirect message rather than a generic "build the UI" prompt
      // that doesn't match what the recommendation label promised.
      const stepKey = (extraContext?.uiStepKey || '') as string;
      return {
        target: 'ui_advisor_step' as PromptTarget,
        title: `Run the UI Advisor on ${process.name}`,
        prompt_text: `This recommendation is run inside the portal, not in Claude Code. Open the UI tab on "${process.name}"${stepKey ? ` and run the "${stepKey.replace(/_/g, ' ')}" step` : ''}; the analyzer surfaces concrete issues you can Fix one-by-one.`,
        estimated_complexity: 'small' as const,
        affected_files: [],
      };
    },

    ui_fix_bulk: () => {
      const sections = buildUIFixBulkSections({
        process,
        extraContext,
        preamble,
        project,
        codebase,
        constraints,
        validation,
        adaptiveContextBlock: '',
      });
      return {
        target: 'ui_fix_bulk' as PromptTarget,
        title: sections.title,
        prompt_text: sections.prompt_text,
        estimated_complexity: 'medium' as const,
        affected_files: [],
      };
    },

    ui_fix_adaptive: () => {
      // Phase 10.5 — adaptive variant of ui_fix_bulk. Same body shape (so
      // callers can swap target without changing payload) but injects a
      // # REMEDIATION CONTEXT block between # THE ISSUES and # WHAT TO DO
      // containing: cluster_type, historical success rate, regression-prone
      // patterns to avoid, sequencing position. Body shared with
      // ui_fix_bulk via buildUIFixBulkSections() so the two stay in sync.
      const ctxBlock = buildRemediationContextBlock(extraContext);
      const sections = buildUIFixBulkSections({
        process,
        extraContext,
        preamble,
        project,
        codebase,
        constraints,
        validation,
        adaptiveContextBlock: ctxBlock,
      });
      return {
        target: 'ui_fix_adaptive' as PromptTarget,
        title: sections.title,
        prompt_text: sections.prompt_text,
        estimated_complexity: 'medium' as const,
        affected_files: [],
      };
    },

    ui_fix: () => {
      const issue = extraContext?.uiIssue || {};
      const issueTitle = issue.title || 'UI issue';
      const issueDesc = issue.description || '';
      const issueSugg = issue.suggestion || '';
      const issueSeverity = issue.severity || 'medium';
      const issueElement = issue.element_id ? `\nElement: ${issue.element_id}` : '';
      const pageRoute = issue.page_route || (process as any).frontend_route || '';
      const pageContext = pageRoute ? `\nPage route: ${pageRoute}` : '';
      return {
        target: 'ui_fix' as PromptTarget,
        title: `Fix: ${issueTitle}`,
        prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nFix one specific UI issue on the "${process.name}" page. Scope is narrow on purpose — do not redesign the page, do not bundle other improvements.\n\n# THE ISSUE\n\nTitle: ${issueTitle}\nSeverity: ${issueSeverity}${issueElement}${pageContext}\n\n${issueDesc}\n\n${issueSugg ? `Suggested approach: ${issueSugg}\n` : ''}\n# WHAT TO DO\n\n1. Locate the page component for "${process.name}" in the frontend tree.\n2. Make the smallest change that resolves the issue described above.\n3. Preserve all other behavior on the page.\n4. Match existing component patterns and design tokens already in use.${constraints}${validation}`,
        estimated_complexity: 'small' as const,
        affected_files: [],
      };
    },

    requirement_implementation: () => {
      const reqList = extraContext?.unmappedRequirements || [];
      const reqText = reqList.length > 0
        ? reqList.map((r: any, i: number) => `${i + 1}. ${r.requirement_text}`).join('\n')
        : 'No specific requirements loaded — check the Requirements tab for details.';
      return {
        target: 'requirement_implementation' as PromptTarget,
        title: `Implement requirements for ${process.name}`,
        prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nImplement the unmapped requirements for the "${process.name}" business process.\n\nThe project already has existing code. Do NOT rebuild infrastructure. Extend what exists to cover these specific requirements.\n\n# BUSINESS CONTEXT\n\n${process.description || 'No description available.'}\n\n# UNMAPPED REQUIREMENTS TO IMPLEMENT\n\n${reqText}\n\n# CURRENT STATE\n\n${existing}\n\n# APPROACH\n\n1. Study the existing codebase structure first\n2. Identify which existing files need to be extended (NOT recreated)\n3. Add new endpoints, services, or components ONLY where they don't exist\n4. Map each requirement to a specific implementation change\n5. Update existing tests or add new ones\n\n# DO NOT\n\n- Create duplicate services or routes that already exist\n- Rebuild the database schema from scratch\n- Create new standalone projects\n- Ignore existing patterns in the codebase${constraints}${validation}`,
        estimated_complexity: 'medium' as const,
        affected_files: [],
      };
    },
  };

  const result = generators[target]();

  // System blocks are Accelerator-specific patterns (Sequelize, Op.iLike,
  // Accelerator file paths). Only inject for the Accelerator project itself;
  // for other projects they cause cross-contamination.
  const isAcceleratorRepo = (ctx.repoUrl || '').includes('ColaberryEnterprise_AI_LeadershipAccelerator');
  if (isAcceleratorRepo) {
    try {
      const { getApplicableBlocks } = require('./acceleration/systemBlocks');
      const blocks = getApplicableBlocks(target);
      if (blocks.length > 0) {
        const blockText = blocks.map((b: any) => b.prompt_fragment).join('\n\n');
        result.prompt_text = result.prompt_text.replace(
          '# CONSTRAINTS',
          `${blockText}\n\n# CONSTRAINTS`
        );
      }
    } catch { /* acceleration layer not loaded — non-critical */ }
  }

  return result;
}

// ── Phase 10.5 helpers ────────────────────────────────────────────────────

/**
 * Shared body builder for ui_fix_bulk + ui_fix_adaptive. The adaptive
 * variant passes a non-empty adaptiveContextBlock; the bulk variant
 * passes empty. Keeping the body in one place ensures the two targets
 * don't drift apart as the prompt template evolves.
 */
function buildUIFixBulkSections(opts: {
  process: any;
  extraContext: any;
  preamble: string;
  project: string;
  codebase: string;
  constraints: string;
  validation: string;
  adaptiveContextBlock: string;
}): { title: string; prompt_text: string } {
  const { process, extraContext, preamble, project, codebase, constraints, validation, adaptiveContextBlock } = opts;
  const issues = (extraContext?.uiIssues || []) as any[];
  const stepKey = (extraContext?.stepKey || '') as string;
  const stepLabel = stepKey ? stepKey.replace(/_/g, ' ') : 'UI improvements';
  const pageRoute = (process as any).frontend_route || '';
  const issuesSection = issues.map((i: any, idx: number) => {
    const sev = i.severity || 'medium';
    const elem = i.element_id ? ` [${i.element_id}]` : '';
    const sugg = i.suggestion ? `\n   Suggested: ${i.suggestion}` : '';
    return `${idx + 1}. **${i.title}** (${sev})${elem}\n   ${i.description || ''}${sugg}`;
  }).join('\n\n');

  const adaptiveSection = adaptiveContextBlock ? `\n${adaptiveContextBlock}\n` : '';

  return {
    title: `Fix ${issues.length} ${stepLabel} issue${issues.length === 1 ? '' : 's'} on ${process.name}`,
    prompt_text: `${preamble}${project}${codebase}# OBJECTIVE\n\nFix the ${issues.length} ${stepLabel} issue${issues.length === 1 ? '' : 's'} listed below on the "${process.name}" page${pageRoute ? ` (${pageRoute})` : ''}.\n\n# SCOPE\n\nDo NOT redesign the page. Make the smallest change per issue that resolves it. Preserve all other behavior.\n\n# THE ISSUES\n\n${issuesSection}\n${adaptiveSection}\n# WHAT TO DO\n\n1. Locate the page component for "${process.name}" in the frontend tree.\n2. For each issue, apply the smallest change that resolves it.\n3. Match existing component patterns and design tokens already in use.\n4. Run any tests that touch this page.${constraints}${validation}`,
  };
}

/**
 * Build the # REMEDIATION CONTEXT block for ui_fix_adaptive. Reads
 * cluster_type, historical_success_rate, regression_prone_patterns,
 * sequence_position from extraContext.adaptiveRemediation. All optional —
 * if a field is missing, the corresponding line is dropped from the block.
 */
interface AdaptiveClusterContext {
  cluster_type?: string;
  historical_success_rate?: number;
  regression_prone_patterns?: Array<{ cluster_signature: string; recommended_alternative: string }>;
  sequence_position?: { position: number; total: number; reason: string };
  confidence?: { confidence: number; tier: string; reasons?: string[] };
}

/**
 * Phase 11 — multi-cluster aware. extraContext.adaptiveRemediation can be:
 *   - { clusters: [ AdaptiveClusterContext, ... ] }                     ← Phase 11 shape
 *   - AdaptiveClusterContext (back-compat for Phase 10.5 callers)
 *
 * Renders one `## Cluster N: <type>` subsection per cluster under a
 * single `# REMEDIATION CONTEXT` header. Lets the prompt carry distinct
 * historical / regression / sequencing data per cluster type when a
 * single bulk-fix spans multiple cluster types.
 */
function buildRemediationContextBlock(extraContext: any): string {
  const raw = extraContext?.adaptiveRemediation;
  if (!raw) return '';
  const clusters: AdaptiveClusterContext[] = Array.isArray(raw?.clusters)
    ? raw.clusters
    : [raw as AdaptiveClusterContext];   // back-compat
  const blocks: string[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const sub = renderClusterSubsection(clusters[i], i + 1, clusters.length);
    if (sub) blocks.push(sub);
  }
  if (blocks.length === 0) return '';
  const header = '# REMEDIATION CONTEXT';
  return `${header}\n\n${blocks.join('\n\n')}`;
}

function renderClusterSubsection(ctx: AdaptiveClusterContext, idx: number, total: number): string {
  const lines: string[] = [];
  const heading = total > 1
    ? `## Cluster ${idx} of ${total}: ${ctx.cluster_type || 'mixed'}`
    : `## Cluster: ${ctx.cluster_type || 'mixed'}`;
  lines.push(heading);
  let any = false;
  if (typeof ctx.historical_success_rate === 'number') {
    lines.push(`Historical success rate for this cluster type on this project: ${Math.round(ctx.historical_success_rate)}/100.`);
    any = true;
  }
  if (ctx.confidence && typeof ctx.confidence.confidence === 'number') {
    lines.push(`Pre-fix confidence: ${ctx.confidence.confidence}/100 (${ctx.confidence.tier}).`);
    if (ctx.confidence.reasons && ctx.confidence.reasons.length > 0) {
      lines.push(`Confidence reasons: ${ctx.confidence.reasons.join(' ')}`);
    }
    any = true;
  }
  if (ctx.sequence_position) {
    lines.push(`Sequence position: step ${ctx.sequence_position.position} of ${ctx.sequence_position.total} — ${ctx.sequence_position.reason}`);
    any = true;
  }
  if (ctx.regression_prone_patterns && ctx.regression_prone_patterns.length > 0) {
    lines.push('');
    lines.push('Regression-prone patterns to AVOID (these have recurred ≥3× in this project):');
    for (const p of ctx.regression_prone_patterns) {
      lines.push(`- \`${p.cluster_signature}\` — ${p.recommended_alternative}`);
    }
    any = true;
  }
  if (!any) return '';
  return lines.join('\n');
}

export interface CombinedPromptInput {
  execution_steps: string[];   // prompt_target values from execution plan
  autonomy_gaps: Array<{ gap_id: string; gap_type: string; title: string; description: string; suggested_agent?: { name: string; description: string; type: string } | null }>;
  include_agents: string[];    // agent names from suggested_agent
}

export async function generateCombinedPrompt(
  processId: string,
  input: CombinedPromptInput,
  projectContext?: ProjectContext,
): Promise<GeneratedPrompt> {
  const process = await Capability.findByPk(processId);
  if (!process) throw new Error('Process not found');

  const ctx = projectContext || {};
  const preamble = buildPreamble();
  const project = buildProjectSection(ctx);
  const codebase = buildCodebaseSection(ctx);
  const constraints = buildConstraints();
  const validation = buildValidation(process.name);
  const backend = process.linked_backend_services || [];
  const frontend = process.linked_frontend_components || [];
  const agents = process.linked_agents || [];
  const existing = describeExisting(backend, frontend, agents);

  const sections: string[] = [];
  let stepCount = 0;

  // Execution steps
  if (input.execution_steps.length > 0) {
    const stepLines: string[] = [];
    for (const target of input.execution_steps) {
      stepCount++;
      try {
        const gen = await generateImprovementPrompt(processId, target as PromptTarget, undefined, ctx);
        // Extract just the objective and what-to-build from the full prompt
        const objectiveMatch = gen.prompt_text.match(/# OBJECTIVE\n([\s\S]*?)(?=\n# (?:CONSTRAINTS|VALIDATION|WHAT TO|DO NOT|UI GUIDE))/);
        stepLines.push(`### Step ${stepCount}: ${gen.title}\n\n${objectiveMatch ? objectiveMatch[1].trim() : gen.title}`);
      } catch {
        stepLines.push(`### Step ${stepCount}: ${target}\n\nImplement ${target.replace(/_/g, ' ')} for "${process.name}".`);
      }
    }
    sections.push(`# EXECUTION STEPS\n\n${stepLines.join('\n\n')}`);
  }

  // Autonomy gaps
  if (input.autonomy_gaps.length > 0) {
    const gapLines = input.autonomy_gaps.map((g, i) =>
      `${i + 1}. **${g.title}** (${g.gap_type})\n   ${g.description}`
    ).join('\n\n');
    sections.push(`# AUTONOMY ENHANCEMENTS\n\nThese are system-detected gaps that need to be filled to move toward autonomous operation.\n\n${gapLines}`);
  }

  // Agent creation
  if (input.include_agents.length > 0) {
    const agentGaps = input.autonomy_gaps.filter(g => g.suggested_agent && input.include_agents.includes(g.suggested_agent.name));
    const agentLines = agentGaps.map((g, i) => {
      const a = g.suggested_agent!;
      return `${i + 1}. **${a.name}** (${a.type} agent)\n   ${a.description}\n   - Register in any existing agent registry\n   - Log all activity for observability\n   - Implement scheduled or event-driven triggers\n   - Add error handling and retry logic`;
    }).join('\n\n');
    sections.push(`# AGENT CREATION\n\nCreate the following monitoring/alerting agents:\n\n${agentLines}\n\nFollow existing agent patterns in the repo. Each agent should be idempotent and safe to rerun.`);
  }

  const totalItems = input.execution_steps.length + input.autonomy_gaps.length + input.include_agents.length;

  const promptText = `${preamble}${project}${codebase}# CURRENT STATE\n\n${existing}\n\n${sections.join('\n\n')}\n\n# APPROACH\n\n1. Study the existing codebase structure first\n2. For each item, identify where it fits in the existing architecture\n3. Follow existing patterns — do not introduce new frameworks\n4. Each item should result in working, testable code\n5. Add appropriate logging and error handling${constraints}${validation}`;

  return {
    target: 'backend_improvement' as PromptTarget,
    title: `Combined Enhancement: ${totalItems} items for ${process.name}`,
    prompt_text: promptText,
    estimated_complexity: totalItems > 3 ? 'large' : totalItems > 1 ? 'medium' : 'small',
    affected_files: [],
  };
}

export async function generateAllPrompts(processId: string, projectContext?: ProjectContext): Promise<GeneratedPrompt[]> {
  const targets: PromptTarget[] = ['backend_improvement', 'frontend_exposure', 'agent_enhancement', 'hitl_adjustment', 'autonomy_upgrade', 'monitoring_gap'];
  const prompts: GeneratedPrompt[] = [];
  for (const target of targets) {
    try { prompts.push(await generateImprovementPrompt(processId, target, undefined, projectContext)); } catch {}
  }
  return prompts;
}
