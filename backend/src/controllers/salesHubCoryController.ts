import { Request, Response } from 'express';
import { z } from 'zod';
import { chatCompletion } from '../intelligence/assistant/openaiHelper';
import { getPinnedFacts } from '../services/salesHubPinnedFacts';

/**
 * POST /api/sales-hub/cory
 * RAG endpoint for the Founding Cohort sales knowledge base (frontend/public/sales-hub).
 * The client retrieves the top-matching Q&A from the KB and sends them as `context`;
 * this composes a natural, grounded answer with the LLM instead of echoing a canned entry.
 * Returns 503 when the LLM is unavailable so the client falls back to local retrieval.
 */

const ContextItem = z.object({
  q: z.string().max(600),
  a: z.string().max(2500),
  detail: z.string().max(2500).optional().default(''),
});

const BodySchema = z.object({
  question: z.string().min(1).max(600),
  context: z.array(ContextItem).max(8).default([]),
});

// The canonical facts Cory grounds on are built per request (services/salesHubPinnedFacts.ts),
// so the Open House date is always the live one rather than a string that goes stale.

const SYSTEM =
  'You are Cory, Colaberry\'s warm, sharp admissions assistant for the Forward Deployed AI Engineer Accelerator. ' +
  'Your user is a Colaberry sales rep talking live to a prospect, so be confident, concise, and human, and write a natural answer in your own words rather than restating a knowledge-base entry verbatim. ' +
  'Ground every factual claim in the PINNED FACTS and the CONTEXT provided. Never invent prices, dates, policies, or numbers. ' +
  'If the answer is not in the facts or context, say you do not have that detail and suggest confirming with Ali. ' +
  'If the question touches total cost or fees, you MUST mention the student-paid Anthropic (about $20/mo) and API (usually under $10/mo) costs that Colaberry does not cover. ' +
  'If it touches refunds, note those terms are drafted and pending final approval. ' +
  'No emoji. No em-dashes. Keep it to a few sentences unless more is clearly needed.';

export async function handleSalesHubCory(req: Request, res: Response): Promise<void> {
  const parsed = BodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  const { question, context } = parsed.data;

  const ctxText = context.length
    ? context
        .map((c, i) => `[${i + 1}] Q: ${c.q}\nA: ${c.a}${c.detail ? `\nMore: ${c.detail}` : ''}`)
        .join('\n\n')
    : '(no specific matches found in the knowledge base)';

  const pinnedFacts = await getPinnedFacts();
  const user =
    `PINNED FACTS:\n${pinnedFacts}\n\n` +
    `CONTEXT (most relevant Q&A from the sales knowledge base):\n${ctxText}\n\n` +
    `The rep asks: ${question}\n\nWrite Cory's answer.`;

  try {
    const reply = await chatCompletion(SYSTEM, user, { maxTokens: 400, temperature: 0.4 });
    if (!reply) {
      res.status(503).json({ error: 'assistant_unavailable' });
      return;
    }
    res.json({ reply: reply.trim() });
  } catch (err) {
    console.error('[SalesHubCory] error:', (err as Error).message);
    res.status(503).json({ error: 'assistant_unavailable' });
  }
}
