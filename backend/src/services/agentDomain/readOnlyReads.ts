/**
 * readOnlyReads: run a domain tool's reads inside a READ ONLY transaction with a statement timeout
 * (CC-20261221-wbaz, Ellis tasks 2 and 3).
 *
 * WHY: Ali, 2026-12-21: "Keep them read-only." A comment saying a tool does not write is a promise;
 * `SET TRANSACTION READ ONLY` makes Postgres refuse any INSERT, UPDATE or DELETE issued inside it
 * (SQLSTATE 25006), so a later edit that adds a write fails loudly instead of quietly writing.
 *
 * TIMEOUT: `SET LOCAL statement_timeout` bounds every statement, so a slow plan on a large table
 * (ai_agent_activity_logs holds ~870k rows a month) ends as an error the tool reports, never a hang.
 *
 * FAILURE MODES: a timeout, a refused write, or a lost connection throws out of `fn`; the transaction
 * rolls back (there is nothing to undo, it only read) and the error reaches the tool, which turns it
 * into a readable error payload. No retry here: one read per call, and the caller can ask again.
 *
 * NOT COVERED: the tool-invocation record that `withToolRecording` writes around every tool call.
 * That is the platform's audit of the call, written outside this transaction, as for every tool.
 */
import type { Transaction } from 'sequelize';
import { sequelize } from '../../config/database';

/** Long enough for an indexed read over 30 days of activity; short enough that a person waits for it. */
export const READ_TIMEOUT_MS = 5000;

export async function inReadOnlyTransaction<T>(fn: (t: Transaction) => Promise<T>, timeoutMs: number = READ_TIMEOUT_MS): Promise<T> {
  const ms = Math.max(1, Math.floor(timeoutMs));
  return sequelize.transaction(async (t) => {
    // Must be the first statement of the transaction, or Postgres refuses it.
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction: t });
    await sequelize.query(`SET LOCAL statement_timeout = ${ms}`, { transaction: t });
    return fn(t);
  });
}
