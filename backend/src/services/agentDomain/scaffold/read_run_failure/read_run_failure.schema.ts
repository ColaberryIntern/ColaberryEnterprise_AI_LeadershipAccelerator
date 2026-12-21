/**
 * read_run_failure: the OpenAI tool schema (CC-20261221-wbaz).
 *
 * Ellis task 3, "why did this run fail?", the third of the three single tasks agreed with Kes on 8 Dec.
 * Plan approved by Ali on 2026-12-21: read only, one failure per call, the facts around it and no cause.
 * It is tested against Quincy's hand-labelled set of about 20 past failures, each with its true cause
 * written down before Ellis runs (change request aab80456, approved 2026-12-08).
 *
 * Capability: platform.scheduler_liveness_watch. Domain: platform (PlatformDomainAgent, "Ellis").
 */
import type OpenAI from 'openai';
import { FAILURE_SOURCES } from '../../../platformOperations/failuresTypes';

export const TOOL_NAME = 'read_run_failure';
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const readRunFailureSchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'What was recorded around this one failure? Give the failure\'s source and id exactly as the Failures tab on '
      + 'Platform Operations shows them. Returns the failure (job, time, full error text, error class, stack, run id) '
      + 'and its context: the job\'s last success before it, its next run after it, retries of the same run, how many '
      + 'times in a row it had failed, and how often the same job and error class failed in the 7 days before. Read '
      + 'only. It names no cause: why the run failed is the judgment Ellis makes and a person checks.',
    parameters: {
      type: 'object',
      properties: {
        source: {
          type: 'string',
          enum: [...FAILURE_SOURCES],
          description: 'Where the failure is recorded: agent_run (a failed activity-log row), dead_letter (a job that used up its retries) or campaign_error.',
        },
        failure_id: {
          type: 'string',
          description: 'The failure\'s id from the Failures tab (a UUID).',
        },
      },
      required: ['source', 'failure_id'],
    },
  },
};
