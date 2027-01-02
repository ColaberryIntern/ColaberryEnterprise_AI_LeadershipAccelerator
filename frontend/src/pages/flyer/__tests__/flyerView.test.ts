import { applyReply, locationError, missingForSave, progressLabel, progressPct } from '../flyerView';
import type { TaskerJob } from '../../../services/flyerJobApi';

const JOB: TaskerJob = {
  name: 'J', status: 'open', pickup: { name: null, store: null, address: null, order_ref: null, notes: null }, progress: { verified: 0, skipped: 0, total: 30 },
  place_types: [], cards: [{ card_id: 'a', source_name: 'A', code: 'ca', state: 'open', place_type: null, last_reject: 'old', stop: null }, { card_id: 'b', source_name: 'B', code: 'cb', state: 'open', place_type: null, last_reject: null, stop: null }],
};

describe('flyerView', () => {
  it('labels progress as X of N, with skipped only when there are any', () => {
    expect(progressLabel({ verified: 7, skipped: 0, total: 30 })).toBe('7 of 30 placed');
    expect(progressLabel({ verified: 7, skipped: 2, total: 30 })).toBe('7 of 30 placed, 2 skipped');
    expect(progressPct({ verified: 15, skipped: 0, total: 30 })).toBe(50);
    expect(progressPct({ verified: 0, skipped: 0, total: 0 })).toBe(0);
  });

  it('names the first missing piece before Save', () => {
    const f = new File(['x'], 'x.jpg');
    expect(missingForSave(null, f, 'gym')).toMatch(/I'm here/);
    expect(missingForSave({ lat: 1, lng: 1, accuracy_m: null }, null, 'gym')).toMatch(/photo/);
    expect(missingForSave({ lat: 1, lng: 1, accuracy_m: null }, f, '')).toMatch(/type of place/);
    expect(missingForSave({ lat: 1, lng: 1, accuracy_m: null }, f, 'gym')).toBeNull();
  });

  it('applies a reply from the server: verified closes the card, rejected keeps it open with the reason; other cards untouched', () => {
    const ok = applyReply(JOB, { created: true, progress: { verified: 1, skipped: 0, total: 30 }, drop: { card_id: 'a', outcome: 'verified', place_type: 'gym', message: null } });
    expect(ok.cards[0]).toMatchObject({ state: 'verified', place_type: 'gym', last_reject: null });
    expect(ok.cards[1]).toBe(JOB.cards[1]);
    expect(ok.progress.verified).toBe(1);
    const no = applyReply(JOB, { created: true, progress: JOB.progress, drop: { card_id: 'a', outcome: 'rejected', place_type: null, message: 'Too close' } });
    expect(no.cards[0]).toMatchObject({ state: 'open', last_reject: 'Too close' });
    // Applying the same reply twice gives the same job (a repeat save answers the same drop).
    expect(applyReply(ok, { created: false, progress: { verified: 1, skipped: 0, total: 30 }, drop: { card_id: 'a', outcome: 'verified', place_type: 'gym', message: null } })).toEqual(ok);
  });

  it('explains each geolocation failure', () => {
    expect(locationError(1)).toMatch(/blocked/);
    expect(locationError(3)).toMatch(/too long/);
    expect(locationError(undefined)).toMatch(/could not be found/);
  });
});
