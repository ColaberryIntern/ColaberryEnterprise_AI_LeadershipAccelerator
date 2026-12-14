import {
  isOutboundContactAction, OUTBOUND_CONTACT_ACTIONS, INTERNAL_ACTIONS,
} from '../../../services/workLedger/outboundContactAction';

describe('isOutboundContactAction', () => {
  it.each([...OUTBOUND_CONTACT_ACTIONS])('listed outbound action %s is outbound', (a) => {
    expect(isOutboundContactAction(a)).toBe(true);
  });

  it.each([...INTERNAL_ACTIONS])('internal hand-off %s is NOT outbound', (a) => {
    expect(isOutboundContactAction(a)).toBe(false);
  });

  it.each([
    'maya_email_send', 'vick_outbound_message', 'sequence_enrollment', 'campaign_enrol_lead',
    'reese_sms_nudge', 'skool_dm',
  ])('unlisted action %s that names a send is caught by the backstop', (a) => {
    expect(isOutboundContactAction(a)).toBe(true);
  });

  it.each(['maya_escalated_reply', 'curriculum_publish', 'admin_reconcile'])('%s is not outbound', (a) => {
    expect(isOutboundContactAction(a)).toBe(false);
  });

  it('boundary: empty, null and undefined are not outbound', () => {
    expect(isOutboundContactAction('')).toBe(false);
    expect(isOutboundContactAction(null)).toBe(false);
    expect(isOutboundContactAction(undefined)).toBe(false);
  });

  it('does not match "dm" inside an unrelated word', () => {
    expect(isOutboundContactAction('admin_reconcile')).toBe(false);
  });
});
