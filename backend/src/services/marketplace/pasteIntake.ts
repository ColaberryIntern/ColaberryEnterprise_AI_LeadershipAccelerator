/**
 * pasteIntake - store a pasted job as a new opportunity (Marketplace Intake MK1.3, CC-20261206-ab28).
 * Parses with pasteParser (pure) and writes with opportunityRepo.upsertOpportunity, so the same paste twice is one row
 * (dedupe on (source, source_job_id)) and the second paste never changes its status, score or Basecamp link.
 * The row starts at status 'new' (the table default) with pulled_by = the person who pasted.
 *
 * Failure modes: unusable input -> PasteParseError (400); a missing/invalid person email -> PasteParseError (400,
 * nothing written); a repository validation error -> OpportunityValidationError (400); a database error propagates
 * (500, logged by the route). No retries: a person re-pastes, and that is idempotent.
 */
import { parsePaste, PasteParseError, type PasteInput } from './pasteParser';
import { upsertOpportunity, type Opportunity } from './opportunityRepo';

export async function intakePaste(input: PasteInput, personEmail: string, now: Date = new Date()): Promise<{ opportunity: Opportunity; inserted: boolean }> {
  const email = String(personEmail ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new PasteParseError('A pasted job must be recorded against a person (email).');
  const parsed = parsePaste(input, now);
  return upsertOpportunity({ ...parsed, pulledBy: email });
}
