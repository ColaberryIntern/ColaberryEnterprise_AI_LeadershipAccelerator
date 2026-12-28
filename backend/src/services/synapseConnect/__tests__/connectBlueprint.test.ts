import { ALI_SIGNATURE_TEXT, lintAliEmail, normalizeAliEmailText, normalizeAliSubject } from '../../email/aliEmailStyle';
import { BlueprintEmailFigureError, buildBlueprintEmail, statesFigure } from '../blueprintEmail';
import { BLUEPRINT_BODY, BLUEPRINT_DAYS, readBlueprint, saveBlueprint } from '../connectBlueprint';
import * as bridgeModule from '../connectLeadBridge';
import { answered, BASE, CHECK, KEY, NOW, SID, SOURCE, world } from './memoryBlueprintWorld';

/**
 * SC4.4 unit tier: saveBlueprint and readBlueprint with every boundary injected. The email ledger fake keeps
 * sendOnce's rules (a sent key refuses, a failed key may be claimed again), so "one email" and "a retry sends once"
 * are checked against the semantics the real ledger enforces. The real-database proof is
 * connectBlueprint.integration.test.ts (CI integration tier).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const logs = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

const body = (o: Record<string, unknown> = {}) => BLUEPRINT_BODY.parse({ key: KEY, inputs: CHECK, ...o });

describe('saveBlueprint: the link', () => {
  it('the link lives 90 days (kit PZ-1 default), pinned as a number rather than read back from the code', () => {
    expect(BLUEPRINT_DAYS).toBe(90);
  });

  it('link only: a 32-character token, live for 90 days, no lead and no email', async () => {
    const w = world();
    await answered(w);
    const r = await saveBlueprint(SID, body(), 'c', w.deps);
    expect(r).toEqual({ status: 'saved', token: 'tok00000000000000000000000000001', expiresAt: new Date('2027-04-12T15:00:00Z'), email: 'none' });
    expect(w.rows.get(SID)).toMatchObject({ selected_key: KEY, inputs: CHECK, lead_id: null });
    expect(w.bridge.createLead).not.toHaveBeenCalled();
    expect(w.send).not.toHaveBeenCalled();
  });

  it('a second save keeps the same link and records the latest numbers; a save after it lapsed gets a new link', async () => {
    const w = world();
    await answered(w);
    const first = await saveBlueprint(SID, body(), 'c', w.deps);
    const again = await saveBlueprint(SID, body({ inputs: { ...CHECK, recovery: 0.75 } }), 'c', w.deps);
    expect(again.status === 'saved' && first.status === 'saved' && again.token).toBe(first.status === 'saved' && first.token);
    expect(w.rows.get(SID)!.inputs).toEqual({ ...CHECK, recovery: 0.75 });
    w.setNow(new Date(NOW.getTime() + (BLUEPRINT_DAYS + 1) * 86_400_000));
    const later = await saveBlueprint(SID, body(), 'c', w.deps);
    expect(later.status === 'saved' && later.token).toBe('tok00000000000000000000000000003');
  });

  it.each([
    ['an unknown session', 'aaaaaaaa-0000-4000-8000-000000000000', KEY, 'no_session'],
    ['a session with no answer yet', SID, KEY, 'no_answer'],
  ])('%s is refused before anything is stored', async (_what, sid, key, status) => {
    const w = world();
    expect(await saveBlueprint(sid, body({ key }), 'c', w.deps)).toEqual({ status });
    expect(w.rows.get(SID)!.blueprint_token).toBeNull();
  });

  it('a key the session was not offered is refused, a library key from another industry included', async () => {
    const w = world();
    await answered(w);
    expect(await saveBlueprint(SID, body({ key: 'healthcare.prior_auth' }), 'c', w.deps)).toEqual({ status: 'not_offered' });
    expect(w.rows.get(SID)!.blueprint_token).toBeNull();
  });
});

describe('saveBlueprint: the email', () => {
  it('link plus email: one card_blueprint lead on the session, one email carrying only the link', async () => {
    const w = world();
    await answered(w);
    const r = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: ' Dana@Example.com ' }), 'c', w.deps);
    expect(r).toMatchObject({ status: 'saved', email: 'sent' });
    expect(w.bridge.createLead).toHaveBeenCalledTimes(1);
    expect(w.bridge.createLead.mock.calls[0][0]).toMatchObject({ email: 'dana@example.com', form_type: 'card_blueprint', consent_contact: false, utm_campaign: SOURCE.slug });
    expect(w.rows.get(SID)!.lead_id).toBe(501);
    expect(w.delivered).toHaveLength(1);
    const [mail] = w.delivered;
    expect(mail).toMatchObject({ recipient: 'dana@example.com', subject: 'Your AI Blueprint', businessEventId: 'synapse-connect-blueprint-tok00000000000000000000000000001' });
    expect(mail.body).toContain(`${BASE}/ali/b/tok00000000000000000000000000001`);
    expect(mail.body.split(ALI_SIGNATURE_TEXT)[0]).not.toMatch(/\$|42,120|1,404|hours|%|workday/i);
  });

  it("the email is signed exactly once, even though its link reads as a signature to the sender's check", async () => {
    const w = world();
    await answered(w);
    await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps);
    const [mail] = w.delivered;
    expect(mail.body.endsWith(ALI_SIGNATURE_TEXT)).toBe(true);
    const sent = normalizeAliEmailText(mail.body);
    expect(sent.split(ALI_SIGNATURE_TEXT).length - 1).toBe(1);
    expect(lintAliEmail({ subject: normalizeAliSubject(mail.subject), text: sent })).toMatchObject({ ok: true });
  });

  it('SC8.2: with an email, the visit\'s taps are summarized for the linked lead; link only summarizes nothing', async () => {
    const w = world();
    await answered(w);
    const summarizeTaps = jest.fn(async () => undefined);
    await saveBlueprint(SID, body(), 'c-link', { ...w.deps, summarizeTaps });
    expect(summarizeTaps).not.toHaveBeenCalled();
    await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c-mail', { ...w.deps, summarizeTaps });
    expect(summarizeTaps).toHaveBeenCalledTimes(1);
    expect(summarizeTaps).toHaveBeenCalledWith(SID, 'c-mail');
  });

  it('twice with the same email: one lead and one email', async () => {
    const w = world();
    await answered(w);
    await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps);
    const second = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'DANA@example.com' }), 'c2', w.deps);
    expect(second).toMatchObject({ status: 'saved', email: 'sent' });
    expect(w.leads).toHaveLength(1);
    expect(w.delivered).toHaveLength(1);
  });

  it('the send fails: the link still works, the failure is logged with its class, and a retry sends once', async () => {
    const w = world({ failFirstSends: 1 });
    await answered(w);
    const first = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps);
    expect(first).toMatchObject({ status: 'saved', email: 'not_sent' });
    expect(logs().find((l) => l.event === 'synapse_connect_blueprint_email_failed')).toMatchObject({ outcome: 'failure', error_class: 'UpstreamUnavailable' });
    expect(await readBlueprint((first as { token: string }).token, w.deps)).not.toBeNull();
    expect(await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps)).toMatchObject({ email: 'sent' });
    expect(await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps)).toMatchObject({ email: 'sent' });
    expect(w.delivered).toHaveLength(1);
    expect(w.leads).toHaveLength(1);
  });

  it('a send that throws (a style refusal) keeps the link and logs the class', async () => {
    const w = world({ throwOnSend: Object.assign(new Error('style'), { name: 'StyleViolationError' }) });
    await answered(w);
    const r = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps);
    expect(r).toMatchObject({ status: 'saved', email: 'not_sent' });
    expect(logs().find((l) => l.event === 'synapse_connect_blueprint_email_failed')?.error_class).toBe('StyleViolationError');
  });

  it.each(['kill_switch_active', 'dev_environment', 'mandrill_not_configured'])('a %s skip sent nothing and says so', async (reason) => {
    const w = world({ skip: reason });
    await answered(w);
    expect(await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps)).toMatchObject({ email: 'not_sent' });
    expect(logs().find((l) => l.event === 'synapse_connect_blueprint_email_skipped')?.context).toMatchObject({ reason });
  });

  it.each(['in_flight', 'duplicate_natural_key'])('a ledger refusal (%s) counts as the one email already on its way', async (reason) => {
    const w = world({ skip: reason });
    await answered(w);
    expect(await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps)).toMatchObject({ email: 'sent' });
  });

  it('a field source that has gone missing: the link is saved, no lead, no email, and the reason is logged', async () => {
    const w = world();
    await answered(w);
    const r = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', { ...w.deps, sourceById: async () => null });
    expect(r).toMatchObject({ status: 'saved', email: 'not_sent' });
    expect(logs().find((l) => l.event === 'synapse_connect_blueprint_email_failed')).toMatchObject({ outcome: 'failure', error_class: 'ContractViolation', context: { reason: 'field_source_missing' } });
    expect(w.bridge.createLead).not.toHaveBeenCalled();
    expect(w.send).not.toHaveBeenCalled();
  });

  it('a bridge refusal sends nothing and links no lead', async () => {
    const w = world();
    await answered(w);
    const spy = jest.spyOn(bridgeModule, 'bridgeToLead').mockResolvedValueOnce({ outcome: 'refused', reason: 'invalid: name' });
    try {
      const r = await saveBlueprint(SID, body({ name: 'Dana Reyes', email: 'dana@example.com' }), 'c', w.deps);
      expect(r).toMatchObject({ status: 'saved', email: 'not_sent' });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(w.send).not.toHaveBeenCalled();
      expect(w.rows.get(SID)!.lead_id).toBeNull();
    } finally { spy.mockRestore(); }
  });
});

describe('BLUEPRINT_BODY', () => {
  it('email is optional; a blank email is no email', () => {
    expect(BLUEPRINT_BODY.parse({ key: KEY, email: '  ', name: '' })).toEqual({ key: KEY });
  });
  it('an email needs a name', () => {
    expect(BLUEPRINT_BODY.safeParse({ key: KEY, email: 'dana@example.com' }).success).toBe(false);
  });
  it.each([
    ['a bad email', { key: KEY, name: 'Dana', email: 'not-an-email' }],
    ['an unknown field', { key: KEY, phone: '2145550100' }],
    ['inputs out of range', { key: KEY, inputs: { ...CHECK, perWeek: 401 } }],
  ])('refuses %s', (_w, b) => {
    expect(BLUEPRINT_BODY.safeParse(b).success).toBe(false);
  });
});

describe('readBlueprint', () => {
  async function saved(w: ReturnType<typeof world>) {
    await answered(w);
    const r = await saveBlueprint(SID, body(), 'c', w.deps);
    if (r.status !== 'saved') throw new Error('fixture');
    return r.token;
  }

  it('a live link: the same blueprint, figures from returnModel, the industry for the crumb', async () => {
    const w = world();
    const b = await readBlueprint(await saved(w), w.deps);
    expect(b).toMatchObject({ industryName: 'Construction', selected: { key: KEY, inputs: CHECK, figures: { recovered: 42_120, hours: 1_404 } } });
  });

  it('an expired link reads as nothing (the page shows the standard card), even one second past', async () => {
    const w = world();
    const token = await saved(w);
    w.setNow(new Date(NOW.getTime() + BLUEPRINT_DAYS * 86_400_000));
    expect(await readBlueprint(token, w.deps)).toBeNull();
    w.setNow(new Date(NOW.getTime() + BLUEPRINT_DAYS * 86_400_000 - 1000));
    expect(await readBlueprint(token, w.deps)).not.toBeNull();
  });

  it.each([
    ['unknown', 'tok00000000000000000000000000099'],
    ['too short', 'tok1'],
    ['carrying a slash', 'tok000000000000000000000000/0001'],
  ])('an %s token reads as nothing', async (_w, token) => {
    const w = world();
    await saved(w);
    expect(await readBlueprint(token, w.deps)).toBeNull();
  });

  it('a malformed token never reaches the store', async () => {
    const w = world();
    await saved(w);
    const findByToken = jest.spyOn(w.deps.store, 'findByToken');
    for (const t of ['tok1', 'tok000000000000000000000000/0001', `${'a'.repeat(31)}=`]) expect(await readBlueprint(t, w.deps)).toBeNull();
    expect(findByToken).not.toHaveBeenCalled();
  });

  it('stored inputs that no longer parse are not trusted', async () => {
    const w = world();
    const token = await saved(w);
    w.rows.get(SID)!.inputs = { perWeek: 'lots' };
    expect(await readBlueprint(token, w.deps)).toBeNull();
  });
});

describe('buildBlueprintEmail', () => {
  const url = `${BASE}/ali/b/tok00000000000000000000000000001`;

  it('passes the same normalize and style lint sendFirstContactAsAli runs', () => {
    const m = buildBlueprintEmail({ name: 'Dana Reyes', title: 'Faster estimates', url });
    expect(lintAliEmail({ subject: normalizeAliSubject(m.subject), text: normalizeAliEmailText(m.body) })).toMatchObject({ ok: true });
    expect(m.body).toMatch(/^Hi Dana,/);
    expect(`${m.subject} ${m.body}`).not.toMatch(/\u2014|free/i);
  });

  it.each(['Save 40 hours a week', 'Cut 30% of the time', 'Recover $42,120', 'Get back 175 workdays'])('refuses a title that states a figure: %s', (title) => {
    expect(() => buildBlueprintEmail({ name: 'Dana', title, url })).toThrow(BlueprintEmailFigureError);
  });

  it('digits in the link itself are not a figure', () => {
    // A token can spell a figure ("/40hours" matches the hours rule once the link is not removed first).
    expect(statesFigure(`Open ${BASE}/ali/b/40hours`, `${BASE}/ali/b/40hours`)).toBe(false);
    expect(statesFigure(`Open ${BASE}/ali/b/40hours or save 40 hours`, `${BASE}/ali/b/40hours`)).toBe(true);
  });
});
