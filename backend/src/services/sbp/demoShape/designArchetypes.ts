/**
 * SIX ROOMS, one per way of watching.
 *
 * D1 let a spec claim how its people watch their agents and made it pay for the claim. D2 made the
 * engine's 28 tokens settable and found that, until it was declared, `app.accent` never reached a
 * published demo at all. This is the join: an attention claim that has already been PROVEN true
 * against the spec's own events now chooses the design, so the room follows the business instead
 * of being picked.
 *
 * ## Why it was three first and is six now
 *
 * Wallboard, gate and chronicle shipped alone because they are the three furthest apart: if the
 * engine could hold those without the layout falling over it could hold the rest, and if it could
 * not, finding out across three rooms meant three things to unpick instead of six. It held, and
 * the measurement that said so is still running, now over fifteen pairs instead of three.
 *
 * The fallback did not go away with the gap that motivated it. A kind this build has never heard
 * of still returns nothing and renders the engine's own look, because dressing an unknown claim
 * in the nearest room would produce a demo that looks decided when it was guessed.
 *
 * ## What an archetype does NOT decide
 *
 * The TRADE. A dental practice and an airline ground crew can both be watched from a wallboard,
 * and under archetypes alone they would be identical. `designRegisters.ts` layers the trade over
 * the room: it owns type, the accent family and the chart series, and it has to earn that from
 * the spec's own nouns and guardrails. The reasons below therefore argue for a room's DEFAULT
 * face and palette, which a proven register may replace.
 *
 * ## Why a derived design is a DEFAULT, never an override
 *
 * Precedence is: an explicit `app.design` first, then the archetype this spec's attention claim
 * earns, then the engine. A business that states its own colors has said something; an archetype
 * is only the engine's best inference from a claim. Inference must never beat a statement.
 *
 * ## What is deliberately not here
 *
 * Density, motion and layout grammar. The engine defines no custom properties for them, and
 * `demoEnginePhone.test.ts` asserts thirteen literal CSS rule substrings including exact padding
 * values, so tokenizing spacing is a fight with that gate for no gain until a token exists that
 * something reads. These three rooms are therefore distinguished by type, palette and chart
 * treatment, which is enough to make them unmistakable and is honest about what moved.
 *
 * Pure. No I/O. No DOM.
 */
import { type DesignToken, type FontStackName } from './designTokens';
import { ATTENTION_MODELS, type AttentionModelKind } from './attentionModel';

/** A complete design: every one of the engine's tokens, stated, with the reasons it was chosen. */
export interface DesignArchetype {
  kind: AttentionModelKind;
  label: string;
  /** Why this room looks like this at all, in one sentence a reader can disagree with. */
  why: string;
  /** Per token group, the reason. The seed of D6's justification gate, written while deciding. */
  reasons: Readonly<Record<string, string>>;
  tokens: Readonly<Record<DesignToken, string>>;
}

const WALLBOARD: DesignArchetype = {
  kind: 'wallboard',
  label: 'Wallboard',
  why: 'Nobody is sitting in front of this. It is read at a glance, from further away than a desk, '
    + 'by someone walking past who needs to know only whether anything is stuck.',
  reasons: {
    type: 'A condensed grotesque with lining figures, because the thing actually being read from '
      + 'across a room is a number, and a humanist face loses its counters at that distance. '
      + 'Rejected: the engine default pairing, which is tuned for a laptop at arm\'s length.',
    brand: 'A saturated blue at full strength. This is the one surface where the accent is doing '
      + 'work at distance rather than decorating a header. Rejected: a muted brand tint, which '
      + 'disappears under room lighting.',
    surface: 'Cool gray ground with white cards, so each tile reads as a separate object from four '
      + 'metres. Rejected: a flat single surface, which merges into one gray rectangle at distance.',
    text: 'Near-black ink and a deliberately dark muted, because gray secondary text is the first '
      + 'thing to fail at distance. Rejected: the softer muted the other rooms use.',
    status: 'Strong, separated status tones: the entire job of this screen is that a problem is '
      + 'visible without reading a word. Rejected: subtle tinted backgrounds.',
    chart: 'High-contrast series against a quiet grid, and an amber now-line, so the eye finds '
      + '"where are we" before it finds any value. Rejected: a soft series, unreadable at range.',
    density: 'Generous rows and wide gaps, because the reader is four metres away and the limit on what they can take in is not screen space, it is how many separate things the eye can land on. A narrow measure keeps the few words there are on one line. Rejected: a dense table, which at this distance is a gray texture.',
    motion: 'A fifth of a second, slow enough that a tile changing registers in peripheral vision. Nobody is looking directly at this when it changes, so an instant swap is a change that did not happen. Rejected: the engine default, tuned for a pointer that is already on the element.',
  },
  tokens: {
    accent: '#0B5FA5',
    'accent-ink': '#FFFFFF',
    rail: '#06304F',
    ground: '#EEF1F4',
    surface: '#FFFFFF',
    ink: '#0E1A24',
    muted: '#44535F',
    line: '#CBD5DD',
    wash: '#E4E9EE',
    'ok-bg': '#E3F0E6',
    'ok-ink': '#19551D',
    att: '#9A5308',
    'att-bg': '#FCF0DF',
    'att-ink': '#6B3A05',
    'att-line': '#EFD4AC',
    'bad-bg': '#FDECEA',
    'bad-ink': '#8C1D18',
    'live-bg': '#E6EEFA',
    'live-ink': '#10367A',
    demo: '#3B2A78',
    display: 'bahnschrift' as FontStackName,
    body: 'system' as FontStackName,
    series: '#0B5FA5',
    'series-soft': '#CFE0EF',
    grid: '#DEE5EB',
    now: '#9A5308',
    'chart-ink': '#0E1A24',
    'chart-muted': '#44535F',
    'row-pad': '16px',
    'card-pad': '24px',
    'stack-gap': '26px',
    measure: '56ch',
    motion: '.20s',
  },
};

const GATE: DesignArchetype = {
  kind: 'gate',
  label: 'Gate',
  why: 'Work is waiting on a person, and the only question is what needs them. Everything that is '
    + 'not the decision should get quieter so the decision gets louder.',
  reasons: {
    type: 'A humanist face at a reading size, because this screen is read carefully by one person '
      + 'about to commit to something, not scanned. Rejected: the condensed face the wallboard '
      + 'uses, which signals urgency this room is trying to remove.',
    brand: 'A deep, desaturated teal. Calm rather than alarming, and distinct from the status '
      + 'tones so the accent never reads as a warning. Rejected: a red family accent, which would '
      + 'compete with the one thing on the page that is genuinely blocking.',
    surface: 'Near-white ground with soft lines and generous wash, so the page recedes and the '
      + 'pending item is the only thing with weight. Rejected: carded tiles, which give every '
      + 'item equal presence.',
    text: 'Softer muted than the wallboard, because secondary text here is genuinely secondary and '
      + 'should not compete. Rejected: the high-contrast muted, which flattens the hierarchy.',
    status: 'Low-saturation tinted backgrounds: an approval queue where every row shouts is a '
      + 'queue nobody reads. Rejected: the wallboard\'s strong tones.',
    chart: 'A restrained series on a pale grid. A chart here is context for a decision, not the '
      + 'subject. Rejected: a high-contrast series, which pulls the eye away from the queue.',
    density: 'Tight rows and close gaps, because this is a queue somebody works down and the honest measure of the screen is how many waiting items fit above the fold. Every row that falls off the bottom is a decision that waits another cycle. Rejected: comfortable spacing, which trades a real item for air.',
    motion: 'A tenth of a second, the quickest value here. This is the one room where the reader is clicking in sequence, and a transition they outrun reads as lag rather than polish. Rejected: a slower, calmer curve, which fights the hand.',
  },
  tokens: {
    accent: '#0F6E63',
    'accent-ink': '#FFFFFF',
    rail: '#0A4A42',
    ground: '#F5F7F6',
    surface: '#FFFFFF',
    ink: '#16231F',
    muted: '#5C6B66',
    line: '#DEE5E2',
    wash: '#EDF2F0',
    'ok-bg': '#E6F2EC',
    'ok-ink': '#11553F',
    att: '#8A5309',
    'att-bg': '#FBF2E3',
    'att-ink': '#633D06',
    'att-line': '#ECD8B4',
    'bad-bg': '#FBECEA',
    'bad-ink': '#8A1F17',
    'live-bg': '#EAF0F8',
    'live-ink': '#1B3B74',
    demo: '#3B2A78',
    display: 'corbel' as FontStackName,
    body: 'corbel' as FontStackName,
    series: '#0F6E63',
    'series-soft': '#D5E8E4',
    grid: '#E6ECEA',
    now: '#8A5309',
    'chart-ink': '#16231F',
    'chart-muted': '#5C6B66',
    'row-pad': '10px',
    'card-pad': '16px',
    'stack-gap': '16px',
    measure: '62ch',
    motion: '.10s',
  },
};

const CHRONICLE: DesignArchetype = {
  kind: 'chronicle',
  label: 'Chronicle',
  why: 'This is read after the fact, by somebody catching up on what happened while they were '
    + 'away. It is an article about a week, not a console, and it should read like one.',
  reasons: {
    type: 'A serif for both display and body, with real italics and text figures. This is the one '
      + 'room whose content is sentences rather than values, and a serif is what sentences are set '
      + 'in. Rejected: the engine\'s grotesque pairing, which makes a narrative look like a status '
      + 'page and invites scanning instead of reading.',
    brand: 'A sienna drawn from print rather than from a UI palette, used sparingly. The accent is '
      + 'a mark on a page here, not a control. Rejected: a saturated blue, which reads as a link '
      + 'and makes every heading look clickable.',
    surface: 'A warm paper ground and an off-white page. Rejected: the cool gray the other rooms '
      + 'use, which is correct for a console and wrong for something read at length.',
    text: 'Warm near-black with a warm muted, so the text sits on the paper rather than on top of '
      + 'it. Rejected: the cool near-black, which fights the warm ground.',
    status: 'Muted, paper-compatible tints. A chronicle reports what happened; nothing in it is '
      + 'live, so nothing in it should look urgent. Rejected: the wallboard\'s signal tones, which '
      + 'would imply the reader can still act on a week-old event.',
    chart: 'Low-contrast series on a warm grid, sized as a figure inside an article. Rejected: a '
      + 'full-width high-contrast chart, which would become the subject of a page that is about '
      + 'the narrative.',
    density: 'The widest measure of the six, at 78 characters, and generous padding to match. This is the room that is READ rather than scanned, by somebody catching up after the fact, and a reading measure is the one spacing decision with actual typographic research behind it. Rejected: the 62ch a queue uses, which turns an account into a column of fragments.',
    motion: 'None. This is a record of what already happened, being read later, and there is nothing live to transition. Zero here is not a stylistic choice but the truthful value: motion would imply the page is showing something arriving. Rejected: animating it anyway, which is the room telling a small lie about its own tempo.',
  },
  tokens: {
    accent: '#8A3324',
    'accent-ink': '#FFFFFF',
    rail: '#4A1B14',
    ground: '#F7F4EF',
    surface: '#FFFDFA',
    ink: '#241F1B',
    muted: '#655C54',
    line: '#E2DAD0',
    wash: '#F0EAE1',
    'ok-bg': '#EAF0E6',
    'ok-ink': '#36521F',
    att: '#8A5F0F',
    'att-bg': '#F8F0DC',
    'att-ink': '#60420A',
    'att-line': '#E8D7AE',
    'bad-bg': '#F8EAE6',
    'bad-ink': '#8A2B1C',
    'live-bg': '#EDEEF6',
    'live-ink': '#333A6B',
    demo: '#3B2A78',
    display: 'sitka' as FontStackName,
    body: 'cambria' as FontStackName,
    series: '#8A3324',
    'series-soft': '#EBD9D3',
    grid: '#EBE3D9',
    now: '#8A5F0F',
    'chart-ink': '#241F1B',
    'chart-muted': '#655C54',
    'row-pad': '14px',
    'card-pad': '24px',
    'stack-gap': '24px',
    measure: '78ch',
    motion: '0s',
  },
};

const LEDGER: DesignArchetype = {
  kind: 'ledger',
  label: 'Ledger',
  why: 'Somebody is reconstructing what happened and in what order, usually because they have to '
    + 'answer for it. Every value has to be findable, comparable and hard to misread.',
  reasons: {
    type: 'A serif with text figures for headings and a monospace for the body, because this is '
      + 'the one room where a figure has to line up under another figure and a reader has to see '
      + 'at a glance that two amounts differ in the third digit. Rejected: a proportional body '
      + 'face, which is more pleasant to read and makes a column of numbers impossible to scan.',
    brand: 'Near-black graphite. A record is written in ink, not in a brand color: an accent with '
      + 'a point of view makes a reader wonder which entries the system is pleased about. '
      + 'Rejected: a saturated hue, which every other room here can afford and this one cannot.',
    surface: 'Cool paper ground with white rows and a visible rule, because the unit a reader '
      + 'works in is the ROW and the row has to have edges. Rejected: the borderless surfaces the '
      + 'other rooms use, which look calmer and let the eye slide between two lines of a record.',
    text: 'Maximum text contrast, and a muted that is still dark enough to read as data rather '
      + 'than as a hint. Rejected: a light muted, which in a record turns secondary values into '
      + 'decoration when they are often the ones being checked.',
    status: 'Desaturated status tones, because in a record a status is a FACT about a past event '
      + 'and not a call to act. Rejected: the bright tones the wallboard needs, which in a long '
      + 'list read as alarms going off on rows nobody is being asked to touch.',
    chart: 'A dense grid with a thin series, since a chart here is read against its axis rather '
      + 'than at a glance. Rejected: a quiet grid, which is right when the shape is the message '
      + 'and wrong when the reader is recovering a value.',
    density: 'The tightest rows of the six, and a wide measure for the prose beside them. An audit is read by comparing one line against the line above it, so adjacency is the whole instrument, while the note explaining an entry is a paragraph and wants room. Rejected: uniform spacing, which treats a record and its explanation alike.',
    motion: 'None. Zero, not merely fast. A record that moves while being read is a record a reader cannot be sure they read, and this is the room whose entire claim is that what it says happened is what happened. Rejected: a short transition, which is harmless everywhere else and is the wrong instinct here.',
  },
  tokens: {
    accent: '#2B2B33',
    'accent-ink': '#FFFFFF',
    rail: '#141418',
    ground: '#F4F4F7',
    surface: '#FFFFFF',
    ink: '#1A1A22',
    muted: '#4E4E5C',
    line: '#D4D4DF',
    wash: '#E9E9F0',
    'ok-bg': '#E8EFE9',
    'ok-ink': '#1F5128',
    att: '#7A5200',
    'att-bg': '#F6EFDE',
    'att-ink': '#5A3C00',
    'att-line': '#E2D3B0',
    'bad-bg': '#F8EBEA',
    'bad-ink': '#86201B',
    'live-bg': '#E8EAF6',
    'live-ink': '#26307A',
    demo: '#3B2A78',
    display: 'constantia' as FontStackName,
    body: 'consolas' as FontStackName,
    series: '#2B2B33',
    'series-soft': '#D8D8E2',
    grid: '#CFCFDA',
    now: '#7A5200',
    'chart-ink': '#1A1A22',
    'chart-muted': '#4E4E5C',
    'row-pad': '9px',
    'card-pad': '18px',
    'stack-gap': '18px',
    measure: '72ch',
    motion: '0s',
  },
};

const COMPANION: DesignArchetype = {
  kind: 'companion',
  label: 'Companion',
  why: 'A person and an agent are working the same problem at the same time, taking turns. The '
    + 'screen is a shared desk rather than a report, and it should feel like one.',
  reasons: {
    type: 'A round humanist sans at a conversational size, because the content here is a '
      + 'back-and-forth and the reader is a participant rather than an audience. Rejected: the '
      + 'serif the chronicle uses, which frames the exchange as something already finished.',
    brand: 'A warm rose. Warmth is the one quality none of the other five rooms has, and it is '
      + 'the right one for the only room a person is inside rather than looking at. Rejected: '
      + 'another blue, which is the default of every console and reads as a system talking AT '
      + 'somebody rather than with them.',
    surface: 'A warm off-white ground with generous wash, so the two voices can be separated by '
      + 'tone instead of by a box around each one. Rejected: hard-edged cards, which turn a '
      + 'conversation into a list of records and lose who said what to whom.',
    text: 'A soft black rather than a true black, because a long exchange read at close range is '
      + 'tiring at maximum contrast. Rejected: the ledger\'s maximum contrast, which is correct '
      + 'for scanning values and wrong for reading sentences.',
    status: 'Status tones pulled toward the warm ground so they sit inside the conversation '
      + 'instead of interrupting it. Rejected: the cool status family the other rooms share, '
      + 'which in a warm room reads as a notification pasted over the top.',
    chart: 'A soft series on an almost invisible grid, because a chart here is something being '
      + 'discussed rather than monitored. Rejected: a high-contrast series, which pulls the eye '
      + 'out of the exchange the room exists to hold.',
    density: 'The engine default rhythm, kept deliberately rather than by omission. A person and an agent are taking turns on one item, so the screen is read at desk distance and at conversational pace, which is exactly what these values were tuned for. Rejected: tightening it, which would be a change made to look like a decision.',
    motion: 'A sixth of a second, a shade slower than the gate. A turn arriving should be noticeable, because the reader is waiting for the other party, not driving. Rejected: the gate value, which makes an agent turn appear as though it had always been there.',
  },
  tokens: {
    accent: '#9B3B6A',
    'accent-ink': '#FFFFFF',
    rail: '#6E2749',
    ground: '#FAF6F7',
    surface: '#FFFFFF',
    ink: '#241B1F',
    muted: '#6A5A60',
    line: '#E8DCE1',
    wash: '#F3E9ED',
    'ok-bg': '#EAF2EA',
    'ok-ink': '#265A2C',
    att: '#96590B',
    'att-bg': '#FBF0E0',
    'att-ink': '#6A3E05',
    'att-line': '#EDD9B8',
    'bad-bg': '#FBEDEC',
    'bad-ink': '#8E2420',
    'live-bg': '#F2EBF5',
    'live-ink': '#5B2A78',
    demo: '#3B2A78',
    display: 'trebuchet' as FontStackName,
    body: 'inter_body' as FontStackName,
    series: '#9B3B6A',
    'series-soft': '#EFD9E3',
    grid: '#EFE6EA',
    now: '#96590B',
    'chart-ink': '#241B1F',
    'chart-muted': '#6A5A60',
    'row-pad': '13px',
    'card-pad': '20px',
    'stack-gap': '20px',
    measure: '64ch',
    motion: '.16s',
  },
};

const SENTINEL: DesignArchetype = {
  kind: 'sentinel',
  label: 'Sentinel',
  why: 'This screen is open for hours and almost always says that nothing is wrong. Its whole job '
    + 'is to stay readable while saying nothing, and to be impossible to miss when it does not.',
  reasons: {
    type: 'The engine\'s own grotesk for headings over a neutral body face, because a watch room '
      + 'should not announce a personality it will be wearing all day. Rejected: a distinctive '
      + 'display face, which is an asset in a room read for thirty seconds and a liability in one '
      + 'read for eight hours.',
    brand: 'A desaturated steel blue. A room that is watched continuously has to have an accent '
      + 'that does not fatigue, and more importantly one that can never be mistaken for the '
      + 'alarm. Rejected: the red and amber families outright, which belong to the only two '
      + 'states on this page that mean something, and a saturated accent of any hue, which '
      + 'becomes noise the reader stops seeing within the hour.',
    surface: 'Cool neutral surfaces with a quiet rule, so that color appearing anywhere on the '
      + 'page means something changed. Rejected: a warm or tinted ground, which spends color the '
      + 'room is deliberately saving.',
    text: 'A cool near-black with a clearly weaker muted, because the reader is scanning for the '
      + 'ONE line that is different and everything else should recede. Rejected: a strong muted, '
      + 'which is right where secondary values are checked and wrong where they are background.',
    status: 'The loudest status family of the six, and the only part of this room allowed to '
      + 'shout. This is the trade the rest of the palette is paying for. Rejected: the ledger\'s '
      + 'desaturated tones, which are correct for a record of what happened and dangerous on a '
      + 'screen somebody is relying on to interrupt them.',
    chart: 'A restrained series under a prominent now-line, because the question is never what '
      + 'the value was but whether it is still inside its bound. Rejected: a strong series, which '
      + 'draws the eye to history on a screen whose subject is the present.',
    density: 'Wide gaps and roomy rows, with the largest stack gap of the six. Silence is the normal state here, so the page is mostly empty on purpose and the spacing has to make that emptiness read as calm rather than as a page still loading. Rejected: filling the space, which is how a quiet system gets made to look busy.',
    motion: 'A third of a second, the slowest non-zero value. The reader is not watching; they are glancing over every few minutes, and the one thing they must not miss is the transition from quiet to not. A change that takes its time is a change that gets seen. Rejected: a quick swap, which in this room is indistinguishable from nothing having happened.',
  },
  tokens: {
    accent: '#3E5C76',
    'accent-ink': '#FFFFFF',
    rail: '#24394B',
    ground: '#F1F3F5',
    surface: '#FFFFFF',
    ink: '#13181D',
    muted: '#5A6672',
    line: '#D6DCE2',
    wash: '#E7EBEF',
    'ok-bg': '#DDF0E1',
    'ok-ink': '#14521C',
    att: '#A85A00',
    'att-bg': '#FFEBCF',
    'att-ink': '#6E3A00',
    'att-line': '#F0C98E',
    'bad-bg': '#FFE3E0',
    'bad-ink': '#8E1710',
    'live-bg': '#DEE8FA',
    'live-ink': '#17317E',
    demo: '#3B2A78',
    display: 'grotesk_display' as FontStackName,
    body: 'system' as FontStackName,
    series: '#3E5C76',
    'series-soft': '#DCE4EB',
    grid: '#E3E8ED',
    now: '#A85A00',
    'chart-ink': '#13181D',
    'chart-muted': '#5A6672',
    'row-pad': '15px',
    'card-pad': '22px',
    'stack-gap': '28px',
    measure: '58ch',
    motion: '.32s',
  },
};

export const DESIGN_ARCHETYPES: ReadonlyArray<DesignArchetype> = [
  WALLBOARD, GATE, CHRONICLE, LEDGER, COMPANION, SENTINEL,
];

/** The attention models that have a room. The rest fall back, on purpose; see the header. */
export const ARCHETYPE_KINDS: ReadonlyArray<AttentionModelKind> = DESIGN_ARCHETYPES.map((a) => a.kind);

/** Every model this engine knows, so a caller can see what is still unhoused. */
export const UNHOUSED_KINDS: ReadonlyArray<AttentionModelKind> = ATTENTION_MODELS
  .filter((k) => !ARCHETYPE_KINDS.includes(k));

/**
 * The design a proven attention claim earns, or null when this way of watching has no room yet.
 *
 * Null is a FALLBACK and not a failure: the caller renders the engine's own look, which is what
 * every demo has always looked like. The alternative, picking the nearest archetype, would dress a
 * ledger as a wallboard on the strength of a guess, which is the behavior this whole ladder exists
 * to end.
 */
export function designForAttention(kind: unknown): Readonly<Record<string, string>> | null {
  const found = DESIGN_ARCHETYPES.find((a) => a.kind === kind);
  return found ? found.tokens : null;
}

export function archetypeFor(kind: unknown): DesignArchetype | null {
  return DESIGN_ARCHETYPES.find((a) => a.kind === kind) || null;
}
