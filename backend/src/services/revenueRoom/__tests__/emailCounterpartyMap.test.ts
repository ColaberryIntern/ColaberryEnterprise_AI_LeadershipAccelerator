import {
  declarationProblem,
  describeThread,
  effectiveCounterpartyMap,
  CONSUMER_MAIL_DOMAINS,
  hasSensitiveParticipant,
  resolveThreadInitiative,
  SEED_MAP,
  WORK_PROVIDER,
  type CounterpartyEntry,
  type IngestibleThread,
} from '../emailCounterpartyMap';

/**
 * R8's decisions, all of them pure, all of them asserted directly.
 *
 * Two things in this file are load bearing beyond ordinary correctness, and they are the
 * reason the module is pure at all:
 *
 *   1. The PRIVACY RULE. Ali decided on 2026-11-30 that a linked thread shows metadata only,
 *      no body text for anyone. `describeThread` is where that is realised, so it is tested
 *      for what it must NOT produce as well as what it must.
 *   2. The TWO EXCLUSIONS A DECLARATION CANNOT OVERRIDE. Ali's personal mailboxes and
 *      financial senders are refused ahead of the map. These are tested WITH a matching
 *      declaration in place, because the only interesting version of the test is the one where
 *      something is actively trying to link them.
 */

const thread = (over: Partial<IngestibleThread> = {}): IngestibleThread => ({
  threadKey: 't1',
  subject: 'Re: Partner onboarding, next steps',
  participants: ['sarah@anthropic.com', 'ali@colaberry.com'],
  providers: [WORK_PROVIDER],
  messageCount: 4,
  firstReceivedAt: new Date('2026-11-12T10:00:00Z'),
  lastReceivedAt: new Date('2026-11-23T16:30:00Z'),
  ...over,
});

const entry = (over: Partial<CounterpartyEntry> = {}): CounterpartyEntry => ({
  kind: 'sender_domain',
  id: 'anthropic.com',
  label: 'Anthropic',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_partner_delivered',
  relation: 'corresponded',
  confidence: 0.8,
  evidence: 'measured in production on 2026-11-30',
  source: 'seed',
  ...over,
});

describe('nothing is linked without a declaration', () => {
  it('links a thread whose counterparty domain is declared', () => {
    const out = resolveThreadInitiative(thread(), [entry()]);
    expect(out.matched).toBe(true);
    if (out.matched) {
      expect(out.entry.initiativeKey).toBe('hypothesis_partner_delivered');
      expect(out.via).toEqual({ kind: 'sender_domain', id: 'anthropic.com' });
    }
  });

  it('refuses an undeclared counterparty and names it as a proposal', () => {
    // The measured reason this matters: ranking the mailbox by volume surfaces Temu and
    // Equifax, so an undeclared thread must be reported, never guessed at.
    const out = resolveThreadInitiative(
      thread({ participants: ['deals@temuemail.com', 'ali@colaberry.com'] }),
      [entry()],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) {
      expect(out.reason).toBe('undeclared_counterparty');
      expect(out.counterparty).toEqual({ kind: 'sender_domain', id: 'temuemail.com' });
    }
  });

  it('prefers an address declaration over a domain declaration', () => {
    // The finer grain is the more specific claim, same rule as R5's todolist beats project.
    const out = resolveThreadInitiative(thread(), [
      entry({ initiativeKey: 'hypothesis_partner_delivered' }),
      entry({ kind: 'sender_address', id: 'sarah@anthropic.com', initiativeKey: 'hypothesis_workforce_funded' }),
    ]);
    expect(out.matched).toBe(true);
    if (out.matched) {
      expect(out.via.kind).toBe('sender_address');
      expect(out.entry.initiativeKey).toBe('hypothesis_workforce_funded');
    }
  });

  it('matches regardless of how the address was typed', () => {
    const out = resolveThreadInitiative(
      thread({ participants: ['Sarah@ANTHROPIC.com'] }),
      [entry({ id: 'Anthropic.Com' })],
    );
    expect(out.matched).toBe(true);
  });

  it('does not propose ourselves as a counterparty to declare', () => {
    const out = resolveThreadInitiative(
      thread({ participants: ['ram@colaberry.com', 'ali@colaberry.com'] }),
      [],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.counterparty).toBeNull();
  });
});

describe('the two exclusions a declaration cannot override', () => {
  it('refuses a personal mailbox even when its counterparty is declared', () => {
    // 6,314 of Ali's personal messages share this table. This is the test that matters:
    // a declaration is in place and the thread is STILL refused.
    const out = resolveThreadInitiative(
      thread({ providers: ['hotmail'] }),
      [entry()],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('personal_mailbox');
  });

  it('refuses a thread mixing the work mailbox with a personal one', () => {
    const out = resolveThreadInitiative(
      thread({ providers: [WORK_PROVIDER, 'gmail_personal'] }),
      [entry()],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('personal_mailbox');
  });

  it('refuses a financial sender even when its domain is declared', () => {
    // The failure guarded here is a mistyped declaration, whose cost is a data-protection
    // incident rather than a wrong number. 1,618 such messages are in the table.
    const out = resolveThreadInitiative(
      thread({ participants: ['alerts@ealerts.bankofamerica.com', 'ali@colaberry.com'] }),
      [entry({ kind: 'sender_domain', id: 'ealerts.bankofamerica.com' })],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('sensitive_sender');
  });

  it('refuses the thread when a sensitive sender is merely cc-ed', () => {
    const out = resolveThreadInitiative(
      thread({ participants: ['sarah@anthropic.com', 'noreply@e.equifax.com'] }),
      [entry()],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('sensitive_sender');
  });

  it('recognises banks, bureaux, tax and payroll senders', () => {
    for (const a of ['x@e.equifax.com', 'y@experian.com', 'z@chase.com', 'p@adp.com',
      'q@paychex.com', 'r@irs.gov', 's@intuit.com', 't@paysimple.com']) {
      expect(hasSensitiveParticipant([a])).toBe(true);
    }
    expect(hasSensitiveParticipant(['sarah@anthropic.com'])).toBe(false);
  });
});

describe('machine senders are NOT excluded', () => {
  it('links a no-reply address when its domain is declared', () => {
    // Bonfire's portal mail comes from a no-reply address and IS the government submission
    // record: 409 threads, the largest genuinely relevant set in the mailbox. Blocking robots
    // would have thrown it away, so whether automated mail counts is left to the declaration.
    const out = resolveThreadInitiative(
      thread({ participants: ['noreply@gobonfire.com', 'ali@colaberry.com'] }),
      [entry({ id: 'gobonfire.com', label: 'Bonfire' })],
    );
    expect(out.matched).toBe(true);
  });
});

describe('a wholesale consumer-mail declaration is reported, not honoured', () => {
  it('refuses to link thousands of threads off one careless declaration', () => {
    const out = resolveThreadInitiative(
      thread({ participants: ['someone@gmail.com', 'ali@colaberry.com'] }),
      [entry({ kind: 'sender_domain', id: 'gmail.com' })],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('consumer_mail_domain');
  });

  it('still allows the individual at a consumer mailbox provider to be declared', () => {
    // A named person at gmail is a real counterparty; the domain is not.
    const out = resolveThreadInitiative(
      thread({ participants: ['someone@gmail.com', 'ali@colaberry.com'] }),
      [entry({ kind: 'sender_address', id: 'someone@gmail.com' })],
    );
    expect(out.matched).toBe(true);
  });

  it('does not propose a consumer mailbox provider as something to declare', () => {
    const out = resolveThreadInitiative(
      thread({ participants: ['someone@gmail.com', 'ali@colaberry.com'] }),
      [],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.counterparty).toBeNull();
  });
});

describe('a row that cannot be pointed at is refused rather than defaulted', () => {
  it('refuses a thread with no stable key', () => {
    const out = resolveThreadInitiative(thread({ threadKey: '   ' }), [entry()]);
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('unusable_row');
  });

  it('refuses a thread with an unusable date', () => {
    // observed_at places the evidence in the story and is never defaulted to now().
    const out = resolveThreadInitiative(
      thread({ firstReceivedAt: new Date('not a date') }),
      [entry()],
    );
    expect(out.matched).toBe(false);
    if (!out.matched) expect(out.reason).toBe('unusable_row');
  });
});

describe('describeThread is the privacy decision in code', () => {
  it('reports subject, counterparty, count and span, and nothing else', () => {
    const d = describeThread(thread(), 'Anthropic');
    expect(d.title).toBe('Re: Partner onboarding, next steps');
    // EXACT equality, not `toContain`. A mutation check proved why: appending anything to
    // `notes` passed every assertion when they were all `toContain`, which means nothing
    // would have stopped a later change putting message text there. `notes` is one of the two
    // fields that reach a screen, so its content is the privacy decision and it is pinned
    // whole. Widening it has to break this test and be argued for.
    expect(d.notes).toBe(
      '4 messages with Anthropic, 2026-11-12 to 2026-11-23. '
      + 'Metadata only: no message text is stored or shown.',
    );
  });

  it('cannot leak body text, because it is never given any', () => {
    // The structural guarantee: IngestibleThread carries no body field, so the metadata-only
    // rule cannot be broken here by accident - only by changing the type and this function
    // together, which is a visible act. Asserted so a future field addition fails loudly.
    const keys = Object.keys(thread());
    expect(keys).not.toContain('body');
    expect(keys).not.toContain('bodyText');
    expect(keys).not.toContain('bodyHtml');
    expect(keys).not.toContain('snippet');
  });

  it('collapses a single-message thread to one date and singular wording', () => {
    const d = describeThread(
      thread({ messageCount: 1, lastReceivedAt: new Date('2026-11-12T10:00:00Z') }),
      'Anthropic',
    );
    expect(d.notes).toContain('1 message with Anthropic, 2026-11-12.');
  });

  it('survives a missing subject rather than rendering an empty title', () => {
    expect(describeThread(thread({ subject: '   ' }), 'X').title).toBe('(no subject)');
  });

  it('caps a runaway subject', () => {
    const d = describeThread(thread({ subject: 'x'.repeat(900) }), 'X');
    expect(d.title.length).toBeLessThanOrEqual(240);
    expect(d.title.endsWith('…')).toBe(true);
  });

  it('points at Gmail, which only the mailbox owner can read', () => {
    const d = describeThread(thread({ threadKey: 'abc 123' }), 'X');
    expect(d.sourceUrl).toBe('https://mail.google.com/mail/u/0/#all/abc%20123');
  });
});

describe('declarations are merged and validated', () => {
  it('lets a stored declaration override the seed for the same counterparty', () => {
    const merged = effectiveCounterpartyMap([
      entry({ id: 'anthropic.com', initiativeKey: 'hypothesis_workforce_funded', source: 'assigned' }),
    ]);
    const hit = merged.find((e) => e.id === 'anthropic.com');
    expect(hit?.initiativeKey).toBe('hypothesis_workforce_funded');
    expect(hit?.source).toBe('assigned');
    // and the rest of the seed survives
    expect(merged.find((e) => e.id === 'gobonfire.com')?.source).toBe('seed');
  });

  it('keeps every seed entry when nothing is stored', () => {
    expect(effectiveCounterpartyMap([])).toHaveLength(SEED_MAP.length);
  });

  it('rejects a bad declaration at declaration time', () => {
    expect(declarationProblem('sender_address', 'notanaddress')).toMatch(/must contain @/);
    expect(declarationProblem('sender_domain', 'a@b.com')).toMatch(/must not contain @/);
    expect(declarationProblem('sender_domain', 'gmail.com')).toMatch(/consumer mailbox provider/);
    expect(declarationProblem('sender_domain', 'ealerts.bankofamerica.com')).toMatch(/never linked/);
    expect(declarationProblem('sender_domain', 'colaberry.com')).toMatch(/is us, not a counterparty/);
    expect(declarationProblem('sender_domain', '')).toMatch(/required/);
  });

  it('accepts a real counterparty declaration', () => {
    expect(declarationProblem('sender_domain', 'anthropic.com')).toBeNull();
    expect(declarationProblem('sender_address', 'someone@gmail.com')).toBeNull();
  });

  it('every seed entry is one the validator would accept', () => {
    // A seed the declaration form would reject is a seed nobody could have written, which
    // means the two rules have drifted apart.
    for (const e of SEED_MAP) {
      expect(declarationProblem(e.kind, e.id)).toBeNull();
      expect(e.evidence.trim().length).toBeGreaterThanOrEqual(10);
      expect(e.confidence).toBeGreaterThan(0);
      expect(e.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('lists the consumer mail domains the intake matcher also blocks', () => {
    expect(CONSUMER_MAIL_DOMAINS).toContain('gmail.com');
    expect(CONSUMER_MAIL_DOMAINS).toContain('hotmail.com');
    expect(CONSUMER_MAIL_DOMAINS).toContain('outlook.com');
  });
});
