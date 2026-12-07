import { cameraErrorName, cameraErrorText, cameraFailure } from '../logic/cameraError';

/** IC2.3: each browser camera error gets the sentence that says what to do (2026-12-07 internship call). */
const err = (name: unknown) => Object.assign(new Error('Could not start video source: Integrated Webcam (0bda:5634)'), { name });

describe('cameraError', () => {
  it.each([
    ['NotAllowedError', 'blocked'], ['PermissionDeniedError', 'blocked'], ['SecurityError', 'blocked'],
    ['NotReadableError', 'busy'], ['TrackStartError', 'busy'], ['AbortError', 'busy'],
    ['NotFoundError', 'missing'], ['DevicesNotFoundError', 'missing'],
    ['OverconstrainedError', 'settings'], ['ConstraintNotSatisfiedError', 'settings'],
    ['TypeError', 'unsupported'], ['SomethingNewError', 'other'], ['Error', 'other'],
  ])('%s is %s', (name, kind) => { expect(cameraFailure(err(name))).toBe(kind); });

  it('the camera held by another app (what Ali hit on a Zoom call) says to close it there, not to allow it', () => {
    const t = cameraErrorText(err('NotReadableError'));
    expect(t).toContain('Another app is using your camera (Zoom, Teams');
    expect(t).not.toMatch(/allow/i);
  });

  it('never shows the browser message (it can name the device); an unknown name is shown for diagnosis', () => {
    for (const n of ['NotAllowedError', 'NotReadableError', 'NotFoundError', 'OverconstrainedError', 'Weird']) expect(cameraErrorText(err(n))).not.toContain('Webcam');
    expect(cameraErrorText(err('SomethingNewError'))).toMatch(/did not start.*\(SomethingNewError\)$/);
  });

  it('boundaries: no error, a non-string name, a name with markup or over 60 characters', () => {
    for (const e of [null, undefined, {}, 'NotAllowedError', err(42)]) expect(cameraFailure(e)).toBe('other');
    expect(cameraErrorText(null)).toBe(cameraErrorText(err('')));
    expect(cameraErrorText(err('<img src=x>'))).not.toContain('<');
    expect(cameraErrorName(err('N'.repeat(200)))).toHaveLength(60);
  });
});
