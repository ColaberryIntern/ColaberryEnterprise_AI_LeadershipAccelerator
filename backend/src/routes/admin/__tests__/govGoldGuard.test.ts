/** GV2.3 gold guard helpers: the typed admin accessor, and the two calls into the approval chain with the route's ids. */
const mockGuard = jest.fn();
const mockGiven = jest.fn();
jest.mock('../../../services/factory/govApprovalsService', () => ({
  goldGateGuard: (...a: unknown[]) => mockGuard(...a), recordGoldGiven: (...a: unknown[]) => mockGiven(...a),
}));
import type { Request } from 'express';
import { adminEmail, goldGiven, goldRefusal } from '../govGoldGuard';

const req = (admin?: { email?: string }): Request => ({ admin, params: { projectId: 'p-1' } } as unknown as Request);

beforeEach(() => jest.clearAllMocks());

it('adminEmail reads the verified payload, empty when there is none', () => {
  expect(adminEmail(req({ email: 'ali@colaberry.com' }))).toBe('ali@colaberry.com');
  expect(adminEmail(req())).toBe('');
});
it('goldRefusal asks the chain for this project and approver, and passes its answer through', async () => {
  mockGuard.mockResolvedValue({ status: 409, body: { error: 'facts review first' } });
  expect(await goldRefusal(req({ email: 'ali@colaberry.com' }))).toEqual({ status: 409, body: { error: 'facts review first' } });
  expect(mockGuard).toHaveBeenCalledWith('p-1', 'ali@colaberry.com');
  mockGuard.mockResolvedValue(null);
  expect(await goldRefusal(req({ email: 'ali@colaberry.com' }))).toBeNull();
});
it('goldGiven records step 3 once, as the signed-in approver', async () => {
  await goldGiven(req({ email: 'ali@colaberry.com' }));
  expect(mockGiven).toHaveBeenCalledTimes(1);
  expect(mockGiven).toHaveBeenCalledWith('p-1', 'ali@colaberry.com', 'ali@colaberry.com');
});
