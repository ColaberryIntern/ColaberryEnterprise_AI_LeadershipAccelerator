import React from 'react';
import { SectionCard } from '../shell';
import DecisionHistory from './DecisionHistory';
import DecisionPanel from './DecisionPanel';
import GrantOutcomePanel from './GrantOutcomePanel';
import DuplicateCandidatesPanel from './DuplicateCandidatesPanel';
import CapabilityConfirmPanel from './CapabilityConfirmPanel';
import ToolBuildHandoffPanel from './ToolBuildHandoffPanel';
import ToolRequestFacts from './ToolRequestFacts';
import TaskPanel from './TaskPanel';
import InstructionsInForce from './InstructionsInForce';
import RequestPackage, { PackageBounced } from './RequestPackage';
import type { ChangeRequest, GroupedTask } from '../../../services/agentDomainApi';
import type {
  AssignExistingToolResult,
  DecisionIssue,
  ProposedToolRequestDecision,
  ToolRequestDecision,
} from '../../../services/toolRequestReviewApi';

/**
 * The right-hand column of `/admin/tool-requests`: everything about the ONE request being read.
 *
 * ## Why this is a component rather than more lines on the page
 *
 * `AdminToolRequestReviewPage.tsx` reached 507 lines when AF12.24's confirm card landed, past
 * this repo's 500-line hard ceiling. CLAUDE.md's Modular Composition Rule is explicit about what
 * happens next: *"When a file or function exceeds the hard ceiling, the next change to it MUST
 * split it before adding new code."* So the handoff card below arrives with the split, not after
 * it.
 *
 * The seam is the honest one. The page owns LOADING and DECIDING: the queue, the fetches, the two
 * calls that record a decision and carry out an assignment. This owns the READING of one request,
 * top to bottom, and holds no state of its own.
 *
 * ## The order of these cards is the argument the screen is making
 *
 * The case, then the task, then the specification, then whether a tool already does it, then
 * whether the capability is confirmed, then the decision, and only then the handoff. Each one is
 * a question that should be settled before the one below it. Moving the handoff above the
 * decision would offer to start a build before anybody decided to have one.
 */

interface Props {
  selected: ChangeRequest;
  task: GroupedTask | null;
  taskProblem: string;
  busy: boolean;
  issues: DecisionIssue[];
  problem: string;
  onDecide: (proposed: ProposedToolRequestDecision) => void | Promise<void>;
  grant: AssignExistingToolResult | null;
  grantIssues: DecisionIssue[];
  grantCode: string;
  grantProblem: string;
  decisions: ToolRequestDecision[];
  historyProblem: string;
}

function when(iso: string | null): string {
  if (!iso) return '';
  return `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT`;
}

export default function SelectedRequestDetail({
  selected,
  task,
  taskProblem,
  busy,
  issues,
  problem,
  onDecide,
  grant,
  grantIssues,
  grantCode,
  grantProblem,
  decisions,
  historyProblem,
}: Props) {
  return (
    <>
      {/* AF11.8 — THE CASE, ABOVE THE FACTS.
          The ten blocks are what you are being asked to decide; the six field groups
          below are the specification of the thing. Reading the specification first is
          how a decision gets made on whether the tool is well described rather than
          on whether it is worth building. */}
      <SectionCard
        title="The case for deciding this"
        subtitle="The ten blocks an agent has to bring before it asks you for anything"
      >
        {selected.readiness?.ready_for_a_human && selected.decision_package ? (
          <RequestPackage pkg={selected.decision_package} />
        ) : (
          <PackageBounced readiness={selected.readiness ?? {
            has_package: false,
            ready_for_a_human: false,
            bounced_blocks: [],
            bounce_reasons: [],
          }}
          />
        )}
      </SectionCard>

      {/* AF12.1 — THE TASK, before the specification of one tool.
          Deciding tool 2 of 3 without seeing the other two is deciding blind, and this
          is the only place it is visible before the decision rather than after it. */}
      <SectionCard
        title="The task this tool is part of"
        subtitle="A task often needs several tools, and they are decided together or they are decided blind"
      >
        <TaskPanel
          task={task}
          requestId={selected.id}
          problem={taskProblem || undefined}
        />
      </SectionCard>

      <SectionCard
        title={selected.title}
        subtitle={`${selected.domain_key} · filed by ${selected.requested_by_identity}${selected.requested_at ? ` · ${when(selected.requested_at)}` : ''}`}
      >
        {selected.tool_request ? (
          <ToolRequestFacts detail={selected.tool_request} />
        ) : (
          <div className="alert alert-warning mb-0" role="alert">
            This request is marked as a tool request but carries no details, so there is
            nothing here to judge. Send it back rather than deciding it.
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Does a tool already do this?"
        subtitle="The duplicate check as it was computed when the request was filed"
      >
        <DuplicateCandidatesPanel check={selected.duplicate_check ?? null} />
      </SectionCard>

      {/* AF12.24 — THE CONFIRM STEP, above the decision and separate from it.
          Measured in production on 29 Nov 2026: zero confirmations existed, so every
          grant this page could record was refused with `capability_not_confirmed`.
          Its own card and its own button, because confirming that a capability is real
          and deciding that an agent may hold a tool for it are two decisions. */}
      <SectionCard
        title="Is this capability confirmed?"
        subtitle="A tool cannot be granted for a capability nobody has confirmed, and confirming grants nothing by itself"
      >
        <CapabilityConfirmPanel
          key={selected.id}
          capabilityId={selected.tool_request?.capability_id ?? null}
        />
      </SectionCard>

      <SectionCard title="Your decision">
        {/* AF11.14's first screen. The instruction box below APPENDS to a log, so a
            decider typing into it without seeing what is already recorded is adding to
            rules they cannot read. The record has had an API since AF11.14 and nothing
            has ever displayed it. */}
        <InstructionsInForce
          agentId={selected.tool_request?.agent_id ?? null}
          capabilityId={selected.tool_request?.capability_id ?? null}
        />

        {/* KEYED ON THE REQUEST, so the panel remounts when the selection changes.
            Without it the panel keeps its own verb and reason across requests: choose
            one, type a denial reason, switch to another, and that reason is still in
            the box ready to be recorded against a request it was never written about. */}
        <DecisionPanel
          key={selected.id}
          options={selected.decision_package?.options ?? []}
          check={selected.duplicate_check ?? null}
          settled={selected.status !== 'submitted'}
          busy={busy}
          issues={issues}
          problem={problem}
          onDecide={onDecide}
        />
      </SectionCard>

      {/* AF12.24 piece 2 — THE HANDOFF, below the decision because it is what the
          decision earns. `approve_to_build` is the verb that earns a scaffold, and until
          now the scaffold route had no caller in any screen, so an approval produced
          nothing a builder could act on. Keyed on the request so one request's opened
          ticket is never shown against another. */}
      <SectionCard
        title="Hand this to Claude Code"
        subtitle="One ticket carrying the scaffold and the prompt, opened once and tracked until the tool is usable"
      >
        <ToolBuildHandoffPanel
          key={selected.id}
          requestId={selected.id}
          status={selected.status}
          toolName={selected.tool_request?.tool_name ?? null}
        />
      </SectionCard>

      {/* AF11.4. Rendered only once an assignment has actually been attempted, so an
          untouched request does not carry a panel about a grant nobody asked for. */}
      {(grant || grantIssues.length > 0 || grantProblem) && (
        <SectionCard
          title="What the grant did"
          subtitle="The write, and whether the agent can use the tool it now holds"
        >
          <GrantOutcomePanel
            result={grant}
            issues={grantIssues}
            code={grantCode}
            problem={grantProblem}
          />
        </SectionCard>
      )}

      <SectionCard title="What has already been decided">
        {/* The error REPLACES the history rather than sitting above it. Rendering both
            put "could not load" directly above "nothing has been decided yet", which
            is the confusion the error exists to prevent: an empty history and a failed
            read are different facts, and the second must not be readable as the first. */}
        {historyProblem ? (
          <div className="alert alert-danger small mb-0" role="alert">{historyProblem}</div>
        ) : (
          <DecisionHistory decisions={decisions} />
        )}
      </SectionCard>
    </>
  );
}
