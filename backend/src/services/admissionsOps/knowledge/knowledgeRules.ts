/**
 * Knowledge rules (AO5.4), pure. "Current approved policy wins":
 *   the CURRENT version of a document on a day = among its versions with status 'approved' and effective_on on or
 *   before that day, the highest version number. A draft, a version under review, a retired one, or an approved one
 *   whose effective date is still in the future is never current; a lower approved version is superseded the day a
 *   higher one takes effect. A RETIRED version that is in effect and newer than that approved one WITHDRAWS the
 *   document: nothing answers from it (retiring is leadership's, like approving). Days are Central calendar days
 *   (YYYY-MM-DD), compared as strings.
 *   retrieve(query) matches every word of the query against the CURRENT versions only (title, area, body) and returns
 *   them with their version and effective date as the citation, or { known: false } when nothing matches.
 */
export interface DocVersion { doc_key: string; kind: string; title: string; area: string; version: number; effective_on: string; status: string; body: string; channel: string | null; created_by: string }

export function currentVersion(versions: DocVersion[], today: string): DocVersion | null {
  const inEffect = (v: DocVersion) => v.effective_on <= today;
  const top = (vs: DocVersion[]) => vs.reduce<DocVersion | null>((best, v) => (!best || v.version > best.version ? v : best), null);
  const approved = top(versions.filter((v) => v.status === 'approved' && inEffect(v)));
  const retired = top(versions.filter((v) => v.status === 'retired' && inEffect(v)));
  return approved && !(retired && retired.version > approved.version) ? approved : null;
}

/** Every document's current version, one per doc_key, by title. */
export function currentDocuments(all: DocVersion[], today: string): DocVersion[] {
  const byKey = new Map<string, DocVersion[]>();
  for (const v of all) byKey.set(v.doc_key, [...(byKey.get(v.doc_key) ?? []), v]);
  return [...byKey.values()].map((vs) => currentVersion(vs, today)).filter((v): v is DocVersion => v !== null).sort((a, b) => a.title.localeCompare(b.title));
}

export interface Citation { doc_key: string; title: string; kind: string; area: string; version: number; effective_on: string; excerpt: string }
export type Retrieval = { known: true; matches: Citation[] } | { known: false; answer: 'not known' };

const words = (q: string) => q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

export function retrieve(all: DocVersion[], query: string, today: string): Retrieval {
  const terms = words(query);
  if (!terms.length) return { known: false, answer: 'not known' };
  const matches = currentDocuments(all, today).filter((d) => {
    const hay = `${d.title} ${d.area} ${d.body}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  }).map((d): Citation => {
    const at = d.body.toLowerCase().indexOf(terms[0]);
    const start = Math.max(0, at - 80);
    return { doc_key: d.doc_key, title: d.title, kind: d.kind, area: d.area, version: d.version, effective_on: d.effective_on, excerpt: d.body.slice(start, start + 240).trim() };
  });
  return matches.length ? { known: true, matches } : { known: false, answer: 'not known' };
}

/** A stable key for a document from its title ("Withdrawals, cancellations" -> "withdrawals-cancellations"). */
export function docKeyOf(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'document';
}
