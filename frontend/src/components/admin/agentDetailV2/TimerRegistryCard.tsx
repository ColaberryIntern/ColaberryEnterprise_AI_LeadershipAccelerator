import React from 'react';
import type { TimerRegistryResult } from '../../../services/domainToolRunApi';

// CC-20261210-b9e0. The answer read_timer_registry_entry gave, laid out so it can be checked against
// the Operations page at a glance: the registry schedule and the override schedule side by side,
// with a word (never colour alone) when they differ, and the ids of the two rows that were read.

export function isTimerRecord(r: unknown): r is TimerRegistryResult {
  return !!r && typeof r === 'object' && (r as { status?: unknown }).status === 'ok'
    && 'timer_name' in (r as object) && 'override_schedule' in (r as object);
}

const yesNo = (b: boolean | null) => (b === null ? 'no row' : b ? 'yes' : 'no');

/** One line for the earlier-runs list. */
export function timerSummary(r: TimerRegistryResult): string {
  return `${r.timer_name}: registry ${r.registry_schedule ?? 'none'}, override ${r.override_schedule}${r.schedules_differ ? ' (differ)' : ''}`;
}

export default function TimerRegistryCard({ result }: { result: TimerRegistryResult }) {
  const rows: Array<[string, string]> = [
    ['Timer', result.timer_name],
    ['Agent (registry name)', result.agent_name ?? 'no registry row'],
    ['Registry schedule', result.registry_schedule ?? 'none'],
    ['Override schedule', result.override_schedule],
    ...(result.override_filed_as ? [['Override filed as', `${result.override_filed_as} (the scheduler's name)`] as [string, string]] : []),
    ['Enabled (registry)', yesNo(result.enabled)],
    ['Override enabled', yesNo(result.override_enabled)],
    ['Trigger type', result.trigger_type ?? 'no row'],
    ['ai_agents row', result.read_rows.ai_agents_id ?? 'none'],
    ['cron_schedule_configs row', result.read_rows.cron_schedule_configs_id ?? 'none'],
  ];
  return (
    <div data-testid="timer-card">
      {result.schedules_differ && (
        <p style={{ margin: '0 0 8px' }}>
          <span className="adv2-pill adv2-warn">Schedules differ</span>{' '}
          override <code>{result.override_schedule}</code>, registry <code>{result.registry_schedule}</code>
        </p>
      )}
      <table style={{ fontSize: 13, borderCollapse: 'collapse' }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th scope="row" style={{ textAlign: 'left', fontWeight: 500, padding: '2px 16px 2px 0' }} className="adv2-muted">{k}</th>
              <td style={{ padding: '2px 0' }}><code>{v}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.note && <p className="adv2-muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>{result.note}</p>}
    </div>
  );
}
