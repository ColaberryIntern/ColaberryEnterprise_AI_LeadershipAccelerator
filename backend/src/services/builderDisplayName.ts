/**
 * How a builder from hire.refactored.ai is named in an Explorer email: first name, in normal case.
 *
 * Ali, 2026-12-23, on a live auto-sent email that read "OBI, ANAMELECHI. K. built a Crash Records
 * Information System": the brain passed the directory name through verbatim and the model copied
 * it. The directory holds names as people typed them - "OBI, ANAMELECHI. K" (last, first, in
 * capitals), "SAmrawit mekonen" - so the prompt now gets the first name only, already cased, and
 * the role cased the same way. The prompt already said "use their first name"; this makes it the
 * only name it has.
 *
 * Pure. Names are never invented: what cannot be read as a name comes back trimmed, not replaced.
 */

/** Kept upper case inside a role when the role is re-cased. */
const ACRONYMS = new Set(['AI', 'QA', 'BI', 'ML', 'IT', 'SQL', 'ERP', 'CRM', 'UX', 'UI', 'HR', 'PMO', 'CEO', 'CTO', 'VP']);

function capitalize(part: string): string {
  return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
}

/**
 * One word, re-cased only when it looks typed wrong: ALL CAPS, all lower case, or two capitals then
 * lower case ("SAmrawit"). A deliberate mixed case such as "McDonald" or "DeShawn" is left alone.
 * Hyphen and apostrophe parts are cased separately: "dimiyo-mbenoun" -> "Dimiyo-Mbenoun".
 */
export function caseWord(word: string): string {
  const letters = word.replace(/[^A-Za-z]/g, '');
  if (letters.length === 0) return word;
  const shouting = letters.length > 1 && letters === letters.toUpperCase();
  const quiet = letters === letters.toLowerCase();
  const doubleCap = /^[A-Z]{2}[a-z]/.test(letters);
  if (!shouting && !quiet && !doubleCap) return word;
  return word.split(/([-'’])/).map((p) => (/^[-'’]$/.test(p) ? p : capitalize(p))).join('');
}

/** "OBI, ANAMELECHI. K" -> "Anamelechi"; "SAmrawit mekonen" -> "Samrawit"; "Megan Dimiyo-Mbenoun" -> "Megan". */
export function builderFirstName(raw: string): string {
  const s = String(raw || '').trim();
  // "Last, First Middle" puts the given name after the comma.
  const given = s.includes(',') ? s.slice(s.indexOf(',') + 1).trim() || s : s;
  const first = (given.split(/\s+/)[0] || '').replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  return first ? caseWord(first) : s;
}

/** "AI SYSTEMS ARCHITECT" -> "AI Systems Architect"; a role already in normal case is unchanged. */
export function builderRole(raw: string | null): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters !== letters.toUpperCase()) return s;
  return s.split(/(\s+)/).map((w) => {
    const bare = w.replace(/[^A-Za-z]/g, '');
    return ACRONYMS.has(bare) ? w : caseWord(w);
  }).join('');
}
