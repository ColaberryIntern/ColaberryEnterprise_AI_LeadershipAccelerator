/**
 * EMITTED BY AF11.6 from the approved tool request for read_curriculum_health_snapshots, then
 * narrowed by hand (CC-20261203-q7dn). Tool request id: af260168-998b-477f-b46d-702abcc616e4.
 *
 * Capability: platform.orchestration_health_watch
 * Domain: platform (PlatformDomainAgent, the agent Quincy Nkwain Ninying is building as "Ellis")
 *
 * The OpenAI tool schema, in the same shape as REESE_TOOLS. The emitted scaffold typed its one
 * input as a required string named from the request's prose ("how many recent snapshots to
 * return (default 20)"); it is narrowed here to an optional integer `limit`, which is what that
 * prose means. Registration is compile-time: this constant is listed in `domainAgentTools.ts`.
 *
 * This module has a type-only import, so at runtime it imports nothing: the registries that ask
 * "is this a real tool" can import it without pulling the models into their boot graph.
 */
import type OpenAI from 'openai';

export const TOOL_NAME = 'read_curriculum_health_snapshots';
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export const readCurriculumHealthSnapshotsSchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'Is the curriculum content healthy, and is the scan still running? Returns the latest Curriculum Health scan '
      + '(score, status, findings and when it ran), whether the scan is overdue against its 5 minute schedule, when the '
      + 'status last changed, and any gaps between recent scans. Read only. A person keeps the judgment: whether a score '
      + 'matters, whether a gap is an outage or a paused agent, and whether anyone should be told.',
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `How many recent scans to look at, newest first (default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}).`,
        },
      },
      required: [],
    },
  },
};
