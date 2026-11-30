/**
 * The class workspace's pure parts (WL4.3): reading the storyline out of a saved deck, and the before-air
 * checklist. Pure, so every rule is a unit test; workspaceService only loads the rows.
 *
 * The storyline comes from the deck itself (its #deckdata block), so it works for any deck saved on the
 * session: Studio-generated, or hand-built like the Nov 23 and Nov 30 episodes.
 * The checklist is computed from real state, never hand-ticked, except "proof marked ready", which only
 * Ali can know and which he marks himself.
 */
export interface StorySlide { title: string; min: number; do: string; say: string[]; read: string; clip: string; follow: string; prompt: string | null; vote: boolean; }
export interface CheckItem { key: 'session' | 'zoom' | 'deck' | 'brief' | 'proof'; label: string; state: 'done' | 'todo' | 'manual'; detail: string; }

/** The slides in a saved deck's #deckdata, or [] when there is no deck or the block is unreadable. */
export function storyline(deckHtml: string | null | undefined): StorySlide[] {
  if (!deckHtml) return [];
  const m = /<script type="application\/json" id="deckdata">([\s\S]*?)<\/script>/.exec(deckHtml);
  if (!m) return [];
  let raw: unknown;
  try { raw = JSON.parse(m[1]); } catch { return []; } // a hand-built deck may carry another format: no storyline, not an error
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return raw.map((d: Record<string, unknown>) => ({
    title: str(d.title), min: Number(d.min) || 0, do: str(d.do), say: Array.isArray(d.say) ? d.say.map(str).filter(Boolean) : [], read: str(d.read), clip: str(d.clip),
    follow: str((d.follow as { heading?: unknown } | null)?.heading), prompt: d.prompt && typeof d.prompt === 'object' ? str((d.prompt as { label?: unknown }).label) || 'Prompt' : null,
    vote: Boolean(str(d.reveal)),
  }));
}

export interface ChecklistInput {
  meetingLink: string | null; zoomMeetingId: string | null; deckSaved: boolean; slides: number;
  planOrigin: 'created' | 'adopted' | null; briefTodoUrl: string | null; briefStatus: string | null; proofReadyAt: string | null;
}

export function checklist(i: ChecklistInput): CheckItem[] {
  const studioPlanned = i.planOrigin === 'created';
  return [
    { key: 'session', label: 'Session in the batch', state: 'done', detail: 'The class is scheduled in the Accelerator.' },
    i.meetingLink && i.zoomMeetingId
      ? { key: 'zoom', label: 'Zoom link set', state: 'done', detail: `Meeting ${i.zoomMeetingId}.` }
      : { key: 'zoom', label: 'Zoom link set', state: 'todo', detail: 'No Zoom link on the session. Add it with Edit.' },
    i.deckSaved
      ? { key: 'deck', label: 'Deck saved', state: 'done', detail: i.slides ? `${i.slides} slides, ready for Present.` : 'A deck is saved for Present.' }
      : { key: 'deck', label: 'Deck saved', state: 'todo', detail: studioPlanned ? 'Build the deck below.' : 'No deck on the session yet.' },
    !studioPlanned
      ? { key: 'brief', label: "Jackie's brief sent", state: 'manual', detail: 'This class was promoted outside Studio.' }
      : i.briefTodoUrl
        ? { key: 'brief', label: "Jackie's brief sent", state: 'done', detail: 'Sent to Jackie in Basecamp.' }
        : { key: 'brief', label: "Jackie's brief sent", state: 'todo', detail: i.briefStatus === 'ready' ? 'Written. Review it and approve to send.' : 'Write the brief below.' },
    i.proofReadyAt
      ? { key: 'proof', label: 'Proof marked ready', state: 'done', detail: 'Marked ready.' }
      : { key: 'proof', label: 'Proof marked ready', state: 'todo', detail: 'Mark it once the proof you will show exists.' },
  ];
}
