/**
 * Where Twilio reports the end of a ConversationRelay session (<Connect action>). Phone calls use it for the
 * human hand-off (VS3.2). A console browser test call (AB3.4, purpose 'test:browser') gets NONE: it has no
 * teammate to hand to, and the action route checks the phone number we own, which a browser call does not
 * have, so Twilio would receive a 400 and speak an application error into the admin's headset. Without an
 * action the call simply ends when the session ends. Pure.
 */
export const BROWSER_TEST_PURPOSE = 'test:browser';

export function relayActionUrl(purpose: string | null | undefined, publicBaseUrl: string | undefined, actionPath: string, ref: () => string): string | undefined {
  if (!publicBaseUrl || purpose === BROWSER_TEST_PURPOSE) return undefined;
  return `${new URL(actionPath, publicBaseUrl).toString()}?ref=${encodeURIComponent(ref())}`;
}
