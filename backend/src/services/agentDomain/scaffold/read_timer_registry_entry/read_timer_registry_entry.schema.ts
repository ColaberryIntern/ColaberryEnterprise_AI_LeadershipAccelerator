/**
 * read_timer_registry_entry: the OpenAI tool schema (CC-20261210-b9e0).
 *
 * From Quincy Nkwain Ninying's approved change request d0230108-b1b3-4986-b525-35a9a369db75
 * (approved by Kes, 2026-12-08; BC 10587591647). It was filed as a change, not a tool, because the
 * tool form's drafter left "Reads" empty; the content is a tool request and is built as one.
 *
 * Capability: platform.scheduler_liveness_watch ("is this timer watched?", Ellis task 1)
 * Domain: platform (PlatformDomainAgent, the agent Quincy is building as "Ellis")
 *
 * Same shape as REESE_TOOLS. Registration is compile-time: this constant is listed in
 * `domainAgentTools.ts`. Type-only import, so the registries that ask "is this a real tool" can
 * import it without pulling the models into their boot graph.
 */
import type OpenAI from 'openai';

export const TOOL_NAME = 'read_timer_registry_entry';
/** ai_agents.agent_name and cron_schedule_configs.agent_name are both VARCHAR(100). */
export const MAX_TIMER_NAME = 100;
/** Every agent_name in production is letters, digits, and the odd underscore, dot or dash. */
export const TIMER_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

export const readTimerRegistryEntrySchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'What schedule is this one timer on? Give one timer name (its agent_name, e.g. WeeklyStrategicBriefing). Returns its '
      + 'agent registry row (registry schedule, enabled, trigger_type) and its production schedule override if one exists '
      + '(override schedule, or "none"), with the ids of the rows read. Read only. Either the registry name or the '
      + 'scheduler\'s name finds the timer, paired the same way the Operations page pairs them. A person keeps the '
      + 'judgment: whether the timer is watched, and what to do about it.',
    parameters: {
      type: 'object',
      properties: {
        timer: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_TIMER_NAME,
          description: 'The timer\'s agent_name, exactly as the registry spells it, e.g. WeeklyStrategicBriefing.',
        },
      },
      required: ['timer'],
    },
  },
};
