import { z } from 'zod';

/**
 * The brand drafter's prompt and output contract (BE3.4, BCE-16; 05_CONTENT_SYSTEM.md "Drafting inputs
 * and outputs"). Pure: messages in, a parsed draft or a named failure out.
 *
 * The model returns JSON only. The CTA, the link and the hashtag line are NOT the model's to write: the
 * drafter appends the program's CTA text deterministically, keeps the link off the body (link policy:
 * offer posts only, and the destination is stored on the item), and caps hashtags in code.
 */

export const DRAFT_PROMPT_VERSION = 'brand-draft-v1';

export const draftOutSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(20).max(3000),
  hashtags: z.array(z.string().trim().regex(/^#?[A-Za-z][\w-]{1,40}$/)).max(3),
  sources: z.array(z.object({ sentence: z.string().trim().min(1), source_line: z.string().trim() })).max(40),
  media_plan: z.string().trim().max(500).optional().default(''),
}).strict();

export type DraftOut = z.infer<typeof draftOutSchema>;

export interface VoiceFields { summary?: unknown; do?: unknown; do_not?: unknown; positioning?: unknown }

export interface DraftInput {
  voice: VoiceFields;
  slotLabel: string | null;
  pillar: string;
  format: string;
  needsMedia: boolean;
  ideaTitle: string;
  ideaText: string;
}

const list = (v: unknown): string => (Array.isArray(v) ? v.map((x) => `- ${String(x)}`).join('\n') : '');

const FORMAT_GUIDE: Record<string, string> = {
  text: 'A text post, 60 to 180 words.',
  long_text: 'A longer text post, 200 to 400 words, still one idea.',
  poll_or_text: 'A short question to the audience, 30 to 80 words, ending with the question.',
  image: 'Text for a single-image post, 40 to 120 words. Describe the image in media_plan.',
  multi_image: 'Text for a multi-image post, 60 to 150 words. List the images, in order, in media_plan.',
  document: 'Text introducing a document carousel, 40 to 100 words. Outline the slides in media_plan.',
  text_or_video: 'A text post, 60 to 180 words.',
};

export function draftMessages(input: DraftInput): Array<{ role: 'system' | 'user'; content: string }> {
  const v = input.voice;
  const system = `You draft LinkedIn posts for one person's personal brand. Return JSON only.

VOICE
${String(v.summary ?? '')}
${String(v.positioning ?? '')}
Do:
${list(v.do)}
Do not:
${list(v.do_not)}

RULES, in order of importance:
1. Never state a fact that is not in SOURCE. Every sentence that contains a number, a name or a date must appear in "sources" with the SOURCE line it came from, copied exactly.
2. If a fact the post needs is not in SOURCE, write a [placeholder] in square brackets instead, e.g. [number of steps]. Never guess.
3. No URLs or links. No call to action: the system adds it. No emojis. No em-dashes. Never say anything costs nothing (the brand rules refuse that word).
4. Never name a person or a company other than Colaberry unless SOURCE names them.
5. Nothing about pricing, guarantees, hiring outcomes or partnerships. Never present Colaberry Training as a source of talent or staff for businesses.
6. At most 3 hashtags, in "hashtags", not in the body.

OUTPUT JSON: {"title": internal title, "body": the post, "hashtags": [..], "sources": [{"sentence": "...", "source_line": "..."}], "media_plan": "..."}`;
  const user = `SLOT: ${input.slotLabel ?? input.pillar} (pillar: ${input.pillar})
FORMAT: ${FORMAT_GUIDE[input.format] ?? FORMAT_GUIDE.text}${input.needsMedia ? ' The video is not ready yet: write the post so it stands on its own without it.' : ''}
IDEA: ${input.ideaTitle}
SOURCE (one line per row):
${input.ideaText.split(/\n+/).map((l) => l.trim()).filter(Boolean).join('\n')}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

export type ParseResult = { ok: true; draft: DraftOut } | { ok: false; problems: string[] };

/** Parses the model's reply against the contract. Never throws: a bad reply is a named failure. */
export function parseDraft(raw: string): ParseResult {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { ok: false, problems: ['The reply was not valid JSON.'] }; }
  const r = draftOutSchema.safeParse(json);
  if (r.success) return { ok: true, draft: r.data };
  return { ok: false, problems: r.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
}
