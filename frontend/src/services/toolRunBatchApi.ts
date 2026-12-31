import api from '../utils/api';
import type { ToolRunReviewVerdict } from './domainToolRunApi';

// Mirrors backend/src/services/agentDomain/toolRunBatchService.ts and
// routes/admin/domainToolRunBatchRoutes.ts (change request 65be66d8). Kept by hand, as its siblings are.

export type TimerVerdict = 'watched' | 'not_watched' | 'cannot_tell';

export interface TimerAnswer {
  timer: string;
  ref: string;
  source: 'registry' | 'named_site' | 'unnamed_site';
  verdict: TimerVerdict;
  reason: string;
  says: string;
  row: string | null;
  schedule: { runs_on: string | null; code_default: string | null; registry: string | null; override: string | null; says: string };
  limits: string[];
  run_id: string | null;
  read_at: string | null;
}

export interface TimerWatchReport {
  counts: { timers: number; look_ups: number; registry: number; named_site: number; unnamed_site: number };
  totals: Record<TimerVerdict, number>;
  failed_reads: string[];
  sites: {
    ellis: { sites: number; unwatched: number };
    page_now: { sites: number; unwatched: number };
    page_baseline: { date: string; sites: number; unwatched: number };
  };
  answers: TimerAnswer[];
}

export interface ToolRunBatchView {
  id: string;
  tool_name: string;
  task_id: string;
  source_commit: string;
  status: 'running' | 'complete' | 'failed';
  started_by: string;
  planned_runs: number;
  runs_done: number;
  failure_class: string | null;
  created_at: string;
  finished_at: string | null;
  review: { verdict: ToolRunReviewVerdict; note: string | null; by: string; at: string } | null;
  can_sign_off: boolean;
  sign_off_by: string[];
  report?: TimerWatchReport | null;
}

/** The tools the server will run as a batch (BATCH_TASKS on the server). */
export const BATCH_TOOLS: ReadonlyArray<string> = ['read_timer_registry_entry'];

const base = (agentId: string) => `/api/admin/agents/${encodeURIComponent(agentId)}/domain-tools`;

export async function startToolRunBatch(agentId: string, tool: string): Promise<ToolRunBatchView> {
  return (await api.post<{ batch: ToolRunBatchView }>(`${base(agentId)}/${encodeURIComponent(tool)}/batches`, {})).data.batch;
}

export async function listToolRunBatches(agentId: string, tool: string): Promise<ToolRunBatchView[]> {
  return (await api.get<{ batches: ToolRunBatchView[] }>(`${base(agentId)}/${encodeURIComponent(tool)}/batches`)).data.batches;
}

export async function getToolRunBatch(agentId: string, batchId: string): Promise<ToolRunBatchView> {
  return (await api.get<{ batch: ToolRunBatchView }>(`${base(agentId)}/batches/${encodeURIComponent(batchId)}`)).data.batch;
}

export async function reviewToolRunBatch(agentId: string, batchId: string, verdict: ToolRunReviewVerdict, note?: string): Promise<ToolRunBatchView> {
  return (await api.post<{ batch: ToolRunBatchView }>(`${base(agentId)}/batches/${encodeURIComponent(batchId)}/review`, note ? { verdict, note } : { verdict })).data.batch;
}
