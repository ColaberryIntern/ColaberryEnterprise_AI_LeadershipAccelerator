/**
 * Open House live build: turns the presenter-approved answers into a real build on the ONE build spine
 * (sbpOrchestrator.startBuild) in platform mode, so the platform itself builds and hosts the Command
 * Center and the Demo, exactly as clientDemo.ts does for clients. No "Sharpen it" interview: the ten
 * answers are the idea.
 *
 * Idempotent: a session that already has a project returns it (a double click on Build never pays twice).
 * Refuses before spending when the platform build is off, no holding enrollment is configured, or the
 * daily cap is reached. Status links are signed (12 h) and minted fresh on every read, never stored.
 */
import { env } from '../../config/env';
import { createDetachedProjectForEnrollment } from '../projectService';
import { startBuild } from '../sbp/sbpOrchestrator';
import { platformBuildOn, runsInLastDay } from '../sbp/platformBuild/queue';
import { platformBuildForPortal } from '../sbp/platformBuild/portalView';
import { composeLiveBuildIdea, liveBuildIntakeFields, questionsFor } from './liveBuildQuestions';
import { getState, saveState } from './liveBuildStore';

export type LiveBuildStart =
  | { ok: true; projectId: string; reused: boolean }
  | { ok: false; reason: 'off' | 'not_configured' | 'daily_cap' | 'not_approved' | 'failed'; error: string };

export interface LiveBuildStatus {
  state: 'none' | 'planning' | 'building' | 'ready' | 'failed';
  project_id: string | null;
  command_center_url: string | null;
  demo_url: string | null;
  /** The product demo, when the build made one (null until it exists). */
  product_demo_url: string | null;
  /** The narrated walkthrough video, attached after the build (null until it exists). */
  walkthrough_video_url: string | null;
  link_expires_at: string | null;
}

const inFlight = new Map<string, Promise<LiveBuildStart>>();

export function startLiveBuild(sessionId: string): Promise<LiveBuildStart> {
  const running = inFlight.get(sessionId);
  if (running) return running;
  const p = start(sessionId).finally(() => inFlight.delete(sessionId));
  inFlight.set(sessionId, p);
  return p;
}

async function start(sessionId: string): Promise<LiveBuildStart> {
  const state = await getState(sessionId);
  if (state.project_id) return { ok: true, projectId: state.project_id, reused: true };
  if (!state.chosen || state.chosen.length === 0) return { ok: false, reason: 'not_approved', error: 'approve the answers first' };
  if (!platformBuildOn()) return { ok: false, reason: 'off', error: 'SBP_PLATFORM_BUILD is not on' };
  if (!env.platformBuildClientEnrollment) return { ok: false, reason: 'not_configured', error: 'PLATFORM_BUILD_CLIENT_ENROLLMENT is not set' };
  if (env.platformBuildDailyMax - (await runsInLastDay()) <= 0) {
    return { ok: false, reason: 'daily_cap', error: `the limit of ${env.platformBuildDailyMax} platform builds a day is reached` };
  }
  try {
    const project = await createDetachedProjectForEnrollment(env.platformBuildClientEnrollment);
    const started = await startBuild({
      projectId: project.id,
      enrollmentId: env.platformBuildClientEnrollment,
      idea: composeLiveBuildIdea(state.chosen, questionsFor(state.question_set)),
      ...liveBuildIntakeFields(state.chosen, questionsFor(state.question_set)),
      name: 'Open House live build',
      size: 'workflow',
      setupMode: 'platform',
    });
    // Recorded AFTER the build starts so a failed start can be retried.
    await saveState(sessionId, { phase: 'building', project_id: started.projectId });
    console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'open_house_live_build_started', outcome: 'success', context: { session_id: sessionId, project_id: started.projectId } }));
    return { ok: true, projectId: started.projectId, reused: false };
  } catch (err) {
    const error_class = err instanceof Error ? err.constructor.name : 'Unknown';
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'open_house_live_build_start_failed', outcome: 'failure', error_class, context: { session_id: sessionId, message: (err as Error)?.message } }));
    return { ok: false, reason: 'failed', error: (err as Error)?.message || 'build could not be started' };
  }
}

export async function liveBuildStatus(sessionId: string): Promise<LiveBuildStatus> {
  const none: LiveBuildStatus = { state: 'none', project_id: null, command_center_url: null, demo_url: null, product_demo_url: null, walkthrough_video_url: null, link_expires_at: null };
  const { project_id: projectId } = await getState(sessionId);
  if (!projectId) return none;
  const view = await platformBuildForPortal(projectId);
  if (view) {
    return {
      state: view.state, project_id: projectId, command_center_url: view.command_center_url, demo_url: view.demo_url,
      product_demo_url: view.product_demo_url, walkthrough_video_url: view.walkthrough_video_url, link_expires_at: view.link_expires_at,
    };
  }
  const { getIntake } = await import('../sbp/planStore');
  const status = (await getIntake(projectId))?.status;
  const stopped = ['failed', 'gate_failed', 'awaiting_repo', 'published'].includes(String(status));
  return { ...none, state: stopped ? 'failed' : 'planning', project_id: projectId };
}
