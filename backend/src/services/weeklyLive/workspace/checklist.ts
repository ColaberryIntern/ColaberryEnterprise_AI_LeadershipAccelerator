/**
 * The before-air checklist on a class workspace (WL4.3). Every item is computed from stored state,
 * never ticked by hand, so it cannot say "ready" about something that is not.
 *
 * "Proof ready" has no field of its own: it is ready when the plan's proof input names something to
 * show (logged assumption, 2026-11-28). A class with no Studio plan shows the plan items as not started.
 */
export interface ChecklistState {
  sessionStatus: string | null; meetingLink: string | null; zoomMeetingId: string | null;
  deckSaved: boolean; deckByStudio: boolean; briefSentUrl: string | null; proof: string | null; hasPlan: boolean;
}
export type ItemStatus = 'done' | 'todo' | 'blocked';
export interface ChecklistItem { key: 'session' | 'zoom' | 'deck' | 'brief' | 'proof'; label: string; status: ItemStatus; detail: string; }

const ROOM = /colaberry\.zoom\.us\/j\/\d{9,11}/;

export function buildChecklist(s: ChecklistState): ChecklistItem[] {
  const live = s.sessionStatus !== null && s.sessionStatus !== 'cancelled';
  return [
    { key: 'session', label: 'Class is on the schedule', status: live ? 'done' : 'blocked', detail: live ? `Status: ${s.sessionStatus}` : 'The class is cancelled or missing.' },
    { key: 'zoom', label: 'Zoom link set', status: s.meetingLink && ROOM.test(s.meetingLink) && s.zoomMeetingId ? 'done' : 'todo', detail: s.meetingLink ? s.meetingLink : 'No Zoom link on the class yet.' },
    { key: 'deck', label: 'Deck saved', status: s.deckSaved ? 'done' : 'todo', detail: s.deckSaved ? (s.deckByStudio ? 'Built by Studio. Present uses it.' : 'A hand-built deck. Present uses it.') : 'No deck yet: Present shows the generated Class Kit.' },
    { key: 'brief', label: "Jackie's brief sent", status: s.briefSentUrl ? 'done' : s.hasPlan ? 'todo' : 'blocked', detail: s.briefSentUrl ? s.briefSentUrl : s.hasPlan ? 'Write and approve the brief.' : 'This class has no Studio plan.' },
    { key: 'proof', label: 'Proof ready', status: s.proof ? 'done' : s.hasPlan ? 'todo' : 'blocked', detail: s.proof ? s.proof : s.hasPlan ? 'No proof named in the plan.' : 'This class has no Studio plan.' },
  ];
}
