/**
 * design_token_drift_scan: the OpenAI tool schema (CC-20261218-cd73).
 *
 * Emitted by AF11.6 from Mihret Netsereab's approved tool request a3d013b3-f1f0-45b7-98d4-626994b94d86
 * (approved to build by Ali, 2026-12-17; BC 10610777448), then narrowed while the handler was written.
 *
 * Capability: product_experience.design_token_drift_audit
 * Domain: product_experience (ProductExperienceDomainAgent, the agent Mihret is building as "Maru")
 *
 * Same shape as REESE_TOOLS. Registration is compile-time: this constant is listed in
 * `domainAgentTools.ts`. Type-only import, so the registries can import it without the handler.
 * Being listed is not a grant, and the grant does not authorise sandbox runs: Maru is at R0, and R3
 * runs need their own decision.
 */
import type OpenAI from 'openai';

export const TOOL_NAME = 'design_token_drift_scan';
export const ARG_COMMIT = 'the_commit_to_scan';
export const ARG_SCOPE = 'what_to_scan_one_page_one_component_or_t';
export const ARG_EXCEPTIONS = 'the_approved_exception_list';
/** The exception lists the tool knows. Today there is one: Mihret's L1 decisions at 48fb4906, accepted by Aleem 2026-12-15. */
export const KNOWN_EXCEPTION_LISTS: readonly string[] = ['L1-48fb4906'];

export const designTokenDriftScanSchema: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: TOOL_NAME,
    description:
      'Reads the platform\'s frontend code at one fixed commit, compares colour and spacing values with the design tokens, and '
      + 'reports with file and line: (1) confirmed drift: exact and exact-ambiguous; (2) near matches, separately, for a person '
      + 'to review, never counted as confirmed drift; (3) gaps: no token fits; (4) unclassified values and open exceptions. It '
      + 'uses fixed, signed rules and the recorded decisions of the approved exception list, and generates no designs. Read '
      + 'only: it never changes code, applies or commits a fix, opens or merges a pull request, deploys, reads production data '
      + 'or secrets, or sends messages. Ali or Kes sign off each run; Aleem approves proposed fixes.',
    parameters: {
      type: 'object',
      properties: {
        [ARG_COMMIT]: {
          type: 'string',
          pattern: '^[0-9a-f]{40}$',
          description: 'The full 40-character commit id of the platform repository to scan, e.g. 48fb4906af0a737bcaa9101ce4d411645f5adaa7.',
        },
        [ARG_SCOPE]: {
          type: 'string',
          description: 'What to scan: "whole" for the whole signed scope, "page:<path>" for one page and the files it imports, or '
            + '"component:<path>" for one file. Paths are repo-relative, e.g. page:frontend/src/pages/admin/AdminLeadsPage.tsx.',
        },
        [ARG_EXCEPTIONS]: {
          type: 'string',
          enum: [...KNOWN_EXCEPTION_LISTS],
          description: 'The approved exception list whose recorded decisions apply: L1-48fb4906 (Mihret\'s L1 decisions, accepted by Aleem on 2026-12-15).',
        },
      },
      required: [ARG_COMMIT, ARG_SCOPE, ARG_EXCEPTIONS],
    },
  },
};
