import { resolveCheckoutCustomerId } from '../checkoutCustomer';
import { Subscription } from '../../../models';
import { findOrCreateCustomer, getCustomerByIdStrict } from '../../paysimpleService';
import { PaySimpleError } from '../../paysimpleErrors';

jest.mock('../../../models', () => ({ Enrollment: {}, Subscription: { findOne: jest.fn() } }));
jest.mock('../../paysimpleService', () => ({ findOrCreateCustomer: jest.fn(), getCustomerByIdStrict: jest.fn() }));

const cfBlock = () => new PaySimpleError('PaySimple API error 403: Sorry, you have been blocked (Cloudflare)', 'AuthError', 403);

function enrollment(extra: Record<string, unknown> = {}) {
  const row: any = { id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', ...extra };
  row.update = jest.fn(async (p: any) => Object.assign(row, p));
  return row;
}

describe('resolveCheckoutCustomerId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (Subscription.findOne as jest.Mock).mockResolvedValue(null);
  });

  it('reuses a stored id that PaySimple confirms is this person', async () => {
    (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 7, Email: 'ADA@x.io ' });
    expect(await resolveCheckoutCustomerId(enrollment({ paysimple_customer_id: '7' }))).toBe('7');
    expect(findOrCreateCustomer).not.toHaveBeenCalled();
  });

  it('mints when PaySimple says the stored id does not exist (404 -> null), and saves it', async () => {
    (getCustomerByIdStrict as jest.Mock).mockResolvedValue(null);
    (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 99 });
    const e = enrollment({ paysimple_customer_id: '7' });
    expect(await resolveCheckoutCustomerId(e)).toBe('99');
    expect(e.paysimple_customer_id).toBe('99');
  });

  it('throws on an outage during the stored-id check and mints nothing', async () => {
    (getCustomerByIdStrict as jest.Mock).mockRejectedValue(cfBlock());
    await expect(resolveCheckoutCustomerId(enrollment({ paysimple_customer_id: '7' }))).rejects.toBeInstanceOf(PaySimpleError);
    expect(findOrCreateCustomer).not.toHaveBeenCalled();
  });

  it('throws on an outage during the prior-subscription check and mints nothing', async () => {
    (Subscription.findOne as jest.Mock).mockResolvedValue({ paysimple_customer_id: '8' });
    (getCustomerByIdStrict as jest.Mock).mockRejectedValue(new PaySimpleError('timed out', 'TimeoutError'));
    await expect(resolveCheckoutCustomerId(enrollment())).rejects.toBeInstanceOf(PaySimpleError);
    expect(findOrCreateCustomer).not.toHaveBeenCalled();
  });

  it('still mints when the prior-subscription DATABASE lookup fails (not an outage)', async () => {
    (Subscription.findOne as jest.Mock).mockRejectedValue(new Error('db down'));
    (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
    expect(await resolveCheckoutCustomerId(enrollment())).toBe('42');
  });

  it('does not rewrite the enrollment when the id is already the one stored', async () => {
    (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 7, Email: 'ada@x.io' });
    const e = enrollment({ paysimple_customer_id: '7' });
    await resolveCheckoutCustomerId(e);
    expect(e.update).not.toHaveBeenCalled();
  });

  it('keeps going when saving the minted id fails (the subscription row still records it)', async () => {
    (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
    const e = enrollment();
    e.update = jest.fn().mockRejectedValue(new Error('db down'));
    expect(await resolveCheckoutCustomerId(e)).toBe('42');
  });
});
