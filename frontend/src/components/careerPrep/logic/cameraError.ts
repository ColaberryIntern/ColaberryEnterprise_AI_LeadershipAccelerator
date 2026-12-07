/**
 * IC2.3 (Ali on the 2026-12-07 internship call, demoing the on-camera round: "I don't know why my camera's not coming
 * on, I gotta troubleshoot it."). Every camera failure used to read "Allow the camera and microphone", including the
 * one Ali hit: on Windows another app (Zoom, Teams) holding the camera fails getUserMedia with NotReadableError, and
 * allowing it again changes nothing. Each browser error name now gets the sentence that says what to actually do.
 *
 * Pure: the error in, one sentence out. Unknown or missing names get a generic sentence with the name, never the
 * browser's own message (which can carry device labels).
 */
export type CameraFailure = 'blocked' | 'busy' | 'missing' | 'settings' | 'unsupported' | 'other';

const NAME_TO_FAILURE: Record<string, CameraFailure> = {
  NotAllowedError: 'blocked',
  PermissionDeniedError: 'blocked', // older Chrome
  SecurityError: 'blocked',
  NotReadableError: 'busy',
  TrackStartError: 'busy', // older Chrome
  AbortError: 'busy',
  NotFoundError: 'missing',
  DevicesNotFoundError: 'missing', // older Chrome
  OverconstrainedError: 'settings',
  ConstraintNotSatisfiedError: 'settings',
  TypeError: 'unsupported', // no mediaDevices: an insecure page or an embedded browser
};

const TEXT: Record<CameraFailure, string> = {
  blocked: 'The camera is blocked for this site. Click the camera icon in the address bar, choose Allow for the camera and microphone, then press Turn on camera again.',
  busy: 'Another app is using your camera (Zoom, Teams, or another browser tab). Close it there or turn its video off, then press Turn on camera again.',
  missing: 'No camera or microphone was found. Plug one in or check it is switched on, then press Turn on camera again.',
  settings: 'Your camera could not start with these settings. Press Turn on camera again; if it keeps failing, try another browser.',
  unsupported: 'This browser cannot use a camera on this page. Open Career Prep in Chrome or Edge on enterprise.colaberry.ai.',
  other: 'The camera did not start. Press Turn on camera again; if it keeps failing, try Chrome or Edge.',
};

/** The browser's error name (DOMException.name), or '' when there is none. */
export function cameraErrorName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' ? name.slice(0, 60) : '';
}

export function cameraFailure(err: unknown): CameraFailure {
  return NAME_TO_FAILURE[cameraErrorName(err)] ?? 'other';
}

/** The one sentence a student sees. An unknown name is appended in parentheses so a screenshot can be diagnosed. */
export function cameraErrorText(err: unknown): string {
  const kind = cameraFailure(err), name = cameraErrorName(err);
  return kind === 'other' && /^[A-Za-z]+$/.test(name) ? `${TEXT.other} (${name})` : TEXT[kind];
}
