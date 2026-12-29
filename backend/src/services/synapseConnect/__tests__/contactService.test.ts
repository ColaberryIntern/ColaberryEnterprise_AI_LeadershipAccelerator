const logs: Array<Record<string, unknown>> = [];
jest.mock('../connectLog', () => ({ logConnect: (e: Record<string, unknown>) => { logs.push(e); } }));
jest.mock('../connectLeadBridge', () => ({ bridgeToLead: jest.fn() }));
jest.mock('../leadSourceService', () => ({ getCurrentSource: jest.fn() }));
jest.mock('../leadSourceStore', () => ({ sequelizeLeadSourceStore: { findById: jest.fn() } }));
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));

import {
  ContactError, NO_EMAIL_REASON, arrivalFor, attachToContact, changesRecipient, confirmContact, editContact, matchKeys, saveCapture,
} from '../contactService';
import { matchWhere, phoneDigits } from '../contactStore';
import { SOURCE_A, memoryContactDeps } from './memoryContactDeps';

/** SC5.4 unit tier. Invented people only (public repo). The SQL itself is covered by connectContacts.integration. */

const capture = (o: Record<string, unknown> = {}) => ({
  capture_id: 'cap-0001-aaaa', method: 'card_photo',
  fields: { name: 'Marisol Ortega', title: 'Plant Manager', company: 'Ortega Fabrication', email: 'Marisol@Example.com', phone: '(555) 010-3344' },
  ...o,
});

describe('saveCapture', () => {
  it('saves a new capture under the active source with a lowercased email', async () => {
    const m = memoryContactDeps();
    const r = await saveCapture(capture(), null, m.deps);
    expect(r.created).toBe(true);
    expect(r.contact).toMatchObject({ field_lead_source_id: SOURCE_A.id, email: 'marisol@example.com', status: 'captured', capture_method: 'card_photo' });
    expect(r.duplicates).toEqual({ key: null, leads: [], contacts: [] });
  });

  it('the same capture twice is one contact', async () => {
    const m = memoryContactDeps();
    const a = await saveCapture(capture(), null, m.deps);
    const b = await saveCapture(capture({ fields: { name: 'Changed Name' } }), null, m.deps);
    expect(b.created).toBe(false);
    expect(b.contact.id).toBe(a.contact.id);
    expect(b.contact.name).toBe('Marisol Ortega');
    expect(m.contacts).toHaveLength(1);
  });

  it('a new capture with an email already in this source returns that contact', async () => {
    const m = memoryContactDeps();
    const a = await saveCapture(capture(), null, m.deps);
    const b = await saveCapture(capture({ capture_id: 'cap-0002-bbbb' }), null, m.deps);
    expect(b).toMatchObject({ created: false });
    expect(b.contact.id).toBe(a.contact.id);
    expect(m.contacts).toHaveLength(1);
  });

  it.each([
    [{ capture_id: 'short' }, /capture_id/],
    [{ method: 'linkedin' }, /method/],
    [{ fields: { email: 'not-an-email' } }, /email is not valid/],
    [{ fields: { name: 'x'.repeat(201) } }, /fields.name/],
    [{ extra: true }, /body|Unrecognized/],
  ])('refuses a malformed capture (%o)', async (over, msg) => {
    await expect(saveCapture(capture(over), null, memoryContactDeps().deps)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(msg) });
  });
});

describe('duplicate check: email, then phone, then name plus company', () => {
  it('email wins when a lead has it', async () => {
    const m = memoryContactDeps();
    m.leads.push({ id: 7, name: 'M. Ortega', email: 'marisol@example.com', company: null, phone: null });
    m.leads.push({ id: 8, name: 'Someone', email: 'x@example.com', company: null, phone: '555-010-3344' });
    expect((await saveCapture(capture(), null, m.deps)).duplicates).toMatchObject({ key: 'email', leads: [{ id: 7 }], contacts: [] });
  });
  it('phone next, matched on digits', async () => {
    const m = memoryContactDeps();
    m.leads.push({ id: 8, name: 'Someone', email: 'x@example.com', company: null, phone: '+1 555.010.3344' });
    expect((await saveCapture(capture(), null, m.deps)).duplicates).toMatchObject({ key: 'phone', leads: [{ id: 8 }] });
  });
  it('name plus company last, against another contact (any case and spacing)', async () => {
    const m = memoryContactDeps();
    await saveCapture(capture({ capture_id: 'cap-0003-cccc', fields: { name: ' marisol ortega', company: 'ORTEGA FABRICATION' } }), null, m.deps);
    const r = await saveCapture(capture({ fields: { name: 'Marisol Ortega', company: 'Ortega Fabrication' } }), null, m.deps);
    expect(r.duplicates).toMatchObject({ key: 'name_company', leads: [], contacts: [{ id: m.contacts[0].id }] });
  });
  it('matchKeys skips keys the contact cannot be matched on', () => {
    expect(matchKeys({ email: null, phone: '12', name: 'A', company: null })).toEqual([]);
    expect(matchKeys({ email: 'a@b.co', phone: '555 010 3344', name: 'A', company: 'B' })).toEqual(['email', 'phone', 'name_company']);
  });
  it('phone digits keep the last ten', () => {
    expect(phoneDigits('+1 (555) 010-3344')).toBe('5550103344');
    expect(matchWhere('phone', { email: null, phone: '555-010-3344', name: null, company: null }).values).toEqual({ phone: '5550103344' });
  });
});

describe('confirmContact', () => {
  it('confirm with an email is one lead under the capture source, captured_card, no consent, no note', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture({ ...capture(), private_note: 'Wants a quote by Friday.' }, null, m.deps);
    const r = await confirmContact(contact.id, m.deps);
    expect(r.lead).toEqual({ outcome: 'created', leadId: 1 });
    expect(r.contact).toMatchObject({ status: 'confirmed', lead_id: 1, lead_refused_reason: null });
    expect(m.bridgeCalls).toHaveLength(1);
    expect(m.bridgeCalls[0]).toMatchObject({ method: 'captured_card', email: 'marisol@example.com', message: '', consent_contact: false, interest_area: 'enterprise',
      fieldSource: { id: SOURCE_A.id }, correlationId: contact.correlation_id });
    expect(JSON.stringify(m.bridgeCalls[0])).not.toContain('quote by Friday');
  });

  it('a double tap is one lead and one bridge call', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture(), null, m.deps);
    await confirmContact(contact.id, m.deps);
    const again = await confirmContact(contact.id, m.deps);
    expect(again.contact.lead_id).toBe(1);
    expect(m.leads).toHaveLength(1);
    expect(m.bridgeCalls).toHaveLength(1);
  });

  it('a voice capture becomes captured_voice', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture({ method: 'voice' }), null, m.deps);
    await confirmContact(contact.id, m.deps);
    expect(m.bridgeCalls[0].method).toBe('captured_voice');
    expect(arrivalFor('manual')).toBe('captured_card');
  });

  it('no email: confirmed, flagged "cannot be a lead yet", no bridge call; adding an email later makes the lead', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture({ fields: { name: 'Dev Patel', company: 'Patel Logistics' } }), null, m.deps);
    const r = await confirmContact(contact.id, m.deps);
    expect(r.lead).toBeNull();
    expect(r.contact).toMatchObject({ status: 'confirmed', lead_id: null, lead_refused_reason: NO_EMAIL_REASON });
    expect(m.bridgeCalls).toHaveLength(0);
    await editContact(contact.id, { email: 'dev@example.com' }, m.deps);
    const later = await confirmContact(contact.id, m.deps);
    expect(later.contact).toMatchObject({ lead_id: 1, lead_refused_reason: null, status: 'confirmed' });
  });

  it('the bridge refusing is recorded and the contact stays confirmed', async () => {
    const m = memoryContactDeps({ bridge: async () => ({ outcome: 'refused', reason: 'lead input failed validation: email' }) });
    const { contact } = await saveCapture(capture(), null, m.deps);
    const r = await confirmContact(contact.id, m.deps);
    expect(r.contact).toMatchObject({ status: 'confirmed', lead_id: null, lead_refused_reason: 'lead input failed validation: email' });
  });

  it('refuses without a name, and for an unknown id', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture({ fields: { email: 'nobody@example.com' } }), null, m.deps);
    await expect(confirmContact(contact.id, m.deps)).rejects.toMatchObject({ status: 400, message: 'Add a name before confirming.' });
    await expect(confirmContact('00000000-0000-4000-8000-999999999999', m.deps)).rejects.toBeInstanceOf(ContactError);
  });
});

describe('edit and attach', () => {
  it('edit changes only the fields sent; an email another contact here holds is a 409', async () => {
    const m = memoryContactDeps();
    const a = (await saveCapture(capture(), null, m.deps)).contact;
    const b = (await saveCapture(capture({ capture_id: 'cap-0009-zzzz', fields: { name: 'Kai Lund', email: 'kai@example.com' } }), null, m.deps)).contact;
    const e = await editContact(b.id, { title: 'Owner' }, m.deps);
    expect(e.contact).toMatchObject({ name: 'Kai Lund', title: 'Owner', email: 'kai@example.com' });
    await expect(editContact(b.id, { email: a.email }, m.deps)).rejects.toMatchObject({ status: 409, errorClass: 'EmailClash' });
  });
  it('an edit that changes the email or the name asks the store to withdraw the follow-up approval; other edits do not', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture(), null, m.deps);
    await editContact(contact.id, { title: 'Owner', private_note: 'Pilot in March.' }, m.deps);
    await editContact(contact.id, { email: 'MARISOL@example.com', name: 'Marisol Ortega' }, m.deps);
    expect(m.revoked).toEqual([]);
    await editContact(contact.id, { email: 'marisol@ortega.example' }, m.deps);
    expect(m.revoked).toEqual([contact.id]);
    await editContact(contact.id, { name: 'Marisol O. Ortega' }, m.deps);
    expect(m.revoked).toEqual([contact.id, contact.id]);
  });
  it('logs the withdrawal only when the store withdrew an approval', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture(), null, m.deps);
    const withdrawn = () => logs.filter((e) => e.event === 'synapse_connect_approval_withdrawn');
    logs.length = 0;
    await editContact(contact.id, { email: 'marisol@ortega.example' }, m.deps);
    expect(withdrawn()).toEqual([expect.objectContaining({ correlationId: contact.correlation_id, context: { contact_id: contact.id, reason: 'recipient_edited' } })]);
    const nothingToWithdraw = memoryContactDeps();
    const c2 = (await saveCapture(capture(), null, nothingToWithdraw.deps)).contact;
    const plain = nothingToWithdraw.deps.update;
    nothingToWithdraw.deps.update = async (id, values) => plain(id, values);
    logs.length = 0;
    await editContact(c2.id, { email: 'marisol@ortega.example' }, nothingToWithdraw.deps);
    expect(withdrawn()).toEqual([]);
  });
  it('an email or name edit while a send holds the card is a 409 Sending and logs no withdrawal', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture(), null, m.deps);
    m.deps.update = async () => 'held';
    logs.length = 0;
    await expect(editContact(contact.id, { email: 'marisol@ortega.example' }, m.deps)).rejects.toMatchObject({ status: 409, errorClass: 'Sending' });
    expect(logs.filter((e) => e.event === 'synapse_connect_approval_withdrawn')).toEqual([]);
  });
  it('a clash refuses the edit before anything is withdrawn', async () => {
    const m = memoryContactDeps();
    const a = (await saveCapture(capture(), null, m.deps)).contact;
    const b = (await saveCapture(capture({ capture_id: 'cap-0011-xxxx', fields: { name: 'Kai Lund', email: 'kai@example.com' } }), null, m.deps)).contact;
    await expect(editContact(b.id, { email: a.email }, m.deps)).rejects.toMatchObject({ status: 409 });
    expect(m.revoked).toEqual([]);
  });
  it('changesRecipient: email or name changed (including cleared or newly added); anything else is not', () => {
    const before = { email: 'kai@example.com', name: 'Kai Lund' };
    expect(changesRecipient(before, { email: 'kai@example.com', name: 'Kai Lund', title: 'Owner' })).toBe(false);
    expect(changesRecipient(before, { title: 'Owner' })).toBe(false);
    expect(changesRecipient(before, { email: 'kai@lund.example' })).toBe(true);
    expect(changesRecipient(before, { email: null })).toBe(true);
    expect(changesRecipient(before, { name: 'Kai' })).toBe(true);
    expect(changesRecipient({ email: null, name: 'Kai Lund' }, { email: 'kai@example.com' })).toBe(true);
    expect(changesRecipient({ email: null, name: null }, { email: null, name: null })).toBe(false);
  });
  it('edit saves the private note ("What did you discuss?") on the admin side and never sends it to the lead', async () => {
    const m = memoryContactDeps();
    const { contact } = await saveCapture(capture(), null, m.deps);
    const e = await editContact(contact.id, { private_note: '  Wants a pilot in March.  ' }, m.deps);
    expect(e.contact.private_note).toBe('Wants a pilot in March.');
    await editContact(contact.id, { private_note: '' }, m.deps);
    expect((await m.deps.byId(contact.id))?.private_note).toBeNull();
    await editContact(contact.id, { private_note: 'Pilot in March.' }, m.deps);
    await confirmContact(contact.id, m.deps);
    expect(JSON.stringify(m.bridgeCalls)).not.toContain('Pilot in March');
    await expect(editContact(contact.id, { private_note: 'x'.repeat(4001) }, m.deps)).rejects.toMatchObject({ status: 400 });
  });
  it('attach marks this capture a duplicate and returns the existing contact; never to itself', async () => {
    const m = memoryContactDeps();
    const a = (await saveCapture(capture(), null, m.deps)).contact;
    const b = (await saveCapture(capture({ capture_id: 'cap-0010-yyyy', fields: { name: 'Marisol Ortega', company: 'Ortega Fabrication' } }), null, m.deps)).contact;
    expect((await attachToContact(b.id, a.id, m.deps)).id).toBe(a.id);
    expect(m.contacts.find((c) => c.id === b.id)?.duplicate_of).toBe(a.id);
    await expect(attachToContact(a.id, a.id, m.deps)).rejects.toMatchObject({ status: 400 });
  });
});
