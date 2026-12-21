/**
 * read_timer_run_history: the OpenAI tool schema (CC-20261221-wbaz).
 *
 * Ellis task 2, "did this timer actually run when it should have?", the second of the three single
 * tasks agreed with Kes on 8 Dec. Plan approved by Ali on 2026-12-21 with the late / silent rule in
 * livenessRule.ts, thresholds reported with every answer, read only.
 *
 * Capability: platform.scheduler_liveness_watch (release behaviour R2: "which scheduled agents have
 * not run when they should have", citing the ai_agents row and the activity-log rows behind it).
 * Domain: platform (PlatformDomainAgent, "Ellis").
 *
 * Type-only import, so the registries can list it without pulling the models into their boot graph.
 */
import type OpenAI from 'openai';
import { MAX_TIMER_NAME } from '../read_timer_registry_entry/read_timer_registry_entry.schema';

export const TOOL_NAME = 'read_timer_run_history';

export const readTimerRunHistorySchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'Did this one timer actually run when it should have? Give one timer name (e.g. AICOOStrategicCycle). Returns a '
      + 'verdict (on_time, late, silent, not_expected or cannot_tell) judged against the schedule the scheduler uses (the '
      + 'override where one is on, else the registry), the thresholds it used, and the run evidence from both records: '
      + 'the registry row\'s last run and the last 30 days of activity-log rows, with the ids of every row read. Read only. '
      + 'A person keeps the judgment: whether a late or silent timer matters, and who should be told.',
    parameters: {
      type: 'object',
      properties: {
        timer: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_TIMER_NAME,
          description: 'The timer\'s agent_name, e.g. AICOOStrategicCycle. The scheduler\'s shorter name also works.',
        },
      },
      required: ['timer'],
    },
  },
};
