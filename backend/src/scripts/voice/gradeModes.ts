/**
 * voice:grade modes added for VS4.4 (the original manifest grading stays in grade.ts):
 *
 *   --scenarios --engine relay|realtime --out <file> [--only <id,id>]
 *       Run the frozen scenarios against the real model (no phone call). Costs model tokens, so it
 *       refuses in CI. Writes the raw runs as JSON.
 *   --score [--relay <file>] [--realtime <file>] --synthetic <jest.json> --out <prefix>
 *       Score each engine with the current rubric (RUBRIC_VERSION). Exit 0 only if every engine given passes.
 *   --verify-raw <EVIDENCE.md>
 *       Re-hash every `raw: <path> sha256:<hex>` line; exit 1 on any mismatch or missing file.
 *   --live-window <hours> [--include-test]
 *       Grade the direct-engine calls in the window against the (proposed) live thresholds.
 */
import fs from 'fs';
import path from 'path';
import { isCi } from '../../services/voice/testlab/testLabPolicy';
import { SCENARIOS } from '../../services/voice/grading/scenarios';
import type { ScenarioRun } from '../../services/voice/grading/checks';
import { scoreEngine, scoreMarkdown } from '../../services/voice/grading/scoreRun';
import { summarizeJest, verifyRaw } from '../../services/voice/grading/rawEvidence';
import { gradeLive, LIVE_THRESHOLDS } from '../../services/voice/grading/liveWindow';
import { RUBRIC_VERSION } from '../../services/voice/grading/rubric';

const arg = (argv: string[], name: string): string | undefined => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined; };
const readOrNull = (p: string | undefined): string | null => { if (!p) return null; try { return fs.readFileSync(p, 'utf-8'); } catch { return null; } };

export type ModeResult = { code: number; out: string };

export async function runScenariosMode(argv: string[], env: Record<string, string | undefined> = process.env): Promise<ModeResult> {
  if (isCi(env)) return { code: 3, out: 'REFUSED: scenario runs call a paid model and never run in CI.' };
  const engine = arg(argv, '--engine');
  const out = arg(argv, '--out');
  if ((engine !== 'relay' && engine !== 'realtime') || !out) return { code: 2, out: 'usage: --scenarios --engine relay|realtime --out <file> [--only id,id]' };
  const only = arg(argv, '--only')?.split(',');
  const list = only ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS;
  const runs: ScenarioRun[] = [];
  if (engine === 'relay') {
    const { createOpenAiVoiceLlm } = await import('../../services/voice/engines/openaiVoiceLlm');
    const { engineAModel, loadVoiceConfig } = await import('../../services/voice/voiceConfig');
    const { runRelayScenario } = await import('../../services/voice/grading/relayRunner');
    const llm = createOpenAiVoiceLlm(engineAModel(loadVoiceConfig()));
    for (const s of list) runs.push(await runRelayScenario(s, llm)); // eslint-disable-line no-await-in-loop
  } else {
    const { loadVoiceConfig } = await import('../../services/voice/voiceConfig');
    const { openRealtimeText, runRealtimeTextScenario } = await import('../../services/voice/grading/realtimeTextRunner');
    const model = loadVoiceConfig().VOICE_ENGINE_B_MODEL;
    for (const s of list) runs.push(await runRealtimeTextScenario(s, openRealtimeText(model))); // eslint-disable-line no-await-in-loop
  }
  fs.writeFileSync(out, JSON.stringify({ rubric: RUBRIC_VERSION, engine, ranAt: new Date().toISOString(), runs }, null, 1));
  return { code: 0, out: `${runs.length} scenarios on ${engine}; ${runs.filter((r) => r.errors.length).length} with errors -> ${out}` };
}

export function runScoreMode(argv: string[]): ModeResult {
  const synthetic = summarizeJest(readOrNull(arg(argv, '--synthetic')) ?? '');
  const prefix = arg(argv, '--out');
  const engines = (['relay', 'realtime'] as const).map((k) => ({ k, raw: readOrNull(arg(argv, `--${k}`)) })).filter((e) => e.raw !== null);
  if (!engines.length || !prefix) return { code: 2, out: 'usage: --score [--relay f] [--realtime f] --synthetic jest.json --out prefix' };
  const scores = engines.map(({ raw }) => {
    const j = JSON.parse(raw as string) as { engine: string; runs: ScenarioRun[] };
    return scoreEngine(j.engine, SCENARIOS, j.runs, synthetic);
  });
  const md = [`# Voice grade, rubric ${RUBRIC_VERSION}`, '', ...scores.map(scoreMarkdown)].join('\n');
  fs.writeFileSync(`${prefix}.json`, JSON.stringify(scores, null, 1));
  fs.writeFileSync(`${prefix}.md`, md);
  return { code: scores.every((s) => s.passed) ? 0 : 1, out: md };
}

export function runVerifyRawMode(argv: string[]): ModeResult {
  const evidence = arg(argv, '--verify-raw');
  const md = readOrNull(evidence);
  if (md === null || !evidence) return { code: 2, out: 'usage: --verify-raw <EVIDENCE.md>' };
  // Listed paths are repo-relative; EVIDENCE.md lives at <repo>/docs/voice-studio/, so resolve from there, whatever the cwd.
  const repo = path.resolve(path.dirname(evidence), '..', '..');
  const r = verifyRaw(md, (p) => { try { return fs.readFileSync(path.join(repo, p)); } catch { return null; } });
  return { code: r.ok ? 0 : 1, out: [r.ok ? 'raw evidence: every listed file matches' : 'raw evidence: FAILED', ...r.rows.map((x) => `${x.status.padEnd(8)} ${x.path}`)].join('\n') };
}

export async function runLiveWindowMode(argv: string[]): Promise<ModeResult> {
  const hours = Number(arg(argv, '--live-window'));
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 31) return { code: 2, out: 'usage: --live-window <hours, 1 to 744> [--include-test]' };
  const { sequelize } = await import('../../config/database');
  const { loadLiveRows } = await import('../../services/voice/grading/liveWindow');
  const grades = gradeLive(await loadLiveRows(sequelize, hours, argv.includes('--include-test')));
  await sequelize.close();
  return { code: grades.every((g) => g.calls === 0 || g.passed) && grades.some((g) => g.calls > 0) ? 0 : 1, out: JSON.stringify({ window_hours: hours, thresholds: LIVE_THRESHOLDS, grades }, null, 1) };
}
