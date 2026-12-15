/**
 * Stop-guard design rule 1 (R1): the kill switch is checked in the AUTOMATED
 * senders, never inside the shared DM plumbing. `sendDmMessage` carries people's
 * own DMs as well as Reese/Dara/Maya, so a flag check there would silence
 * people. `initiateDm` is Reese's thin wrapper; its callers check the flag.
 *
 * Two guards:
 *  - static: neither module imports launchSafety or the shared stop reader;
 *  - behavioural: with the flag ON, and with the flag unreadable, initiateDm
 *    still reaches sendDmMessage and never asks the flag.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../reese/reeseIdentitySeed', () => ({ getReeseEnrollmentId: jest.fn() }));
jest.mock('../dmService', () => ({ openDm: jest.fn(), sendDmMessage: jest.fn() }));
jest.mock('../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(),
  isKillSwitchActiveStrict: jest.fn(),
}));

import { getReeseEnrollmentId } from '../../reese/reeseIdentitySeed';
import { openDm, sendDmMessage } from '../dmService';
import { isKillSwitchActive, isKillSwitchActiveStrict } from '../../launchSafety';
import { initiateDm } from '../../reese/reeseInitiateDmService';

const lenient = isKillSwitchActive as unknown as jest.Mock;
const strict = isKillSwitchActiveStrict as unknown as jest.Mock;

const SERVICES = path.resolve(__dirname, '../..');
const STOP_IMPORT = /from\s+['"][^'"]*(launchSafety|automatedSendStop)['"]|require\(\s*['"][^'"]*(launchSafety|automatedSendStop)['"]/;

beforeEach(() => jest.clearAllMocks());

describe('the shared DM plumbing never reads the kill switch (design rule 1)', () => {
  it.each(['communityRooms/dmService.ts', 'reese/reeseInitiateDmService.ts'])('%s imports no flag reader', (rel) => {
    const src = fs.readFileSync(path.join(SERVICES, rel), 'utf8');
    expect(src).not.toMatch(STOP_IMPORT);
  });

  it('the static check is not vacuous: it does catch an import of the reader', () => {
    expect("import { readAutomatedSendStop } from '../automatedSendStop';").toMatch(STOP_IMPORT);
    expect("import { isKillSwitchActive } from '../launchSafety';").toMatch(STOP_IMPORT);
  });

  it.each([
    ['ON', () => { strict.mockResolvedValue(true); lenient.mockResolvedValue(true); }],
    ['UNREADABLE', () => { strict.mockRejectedValue(new Error('db down')); lenient.mockRejectedValue(new Error('db down')); }],
  ])('flag %s: a DM through initiateDm still posts, and the flag is never asked', async (_l, set) => {
    set();
    (getReeseEnrollmentId as unknown as jest.Mock).mockResolvedValue('reese-1');
    (openDm as unknown as jest.Mock).mockResolvedValue({ roomId: 'room-1' });
    (sendDmMessage as unknown as jest.Mock).mockResolvedValue({ id: 'm-1' });

    await expect(initiateDm('student-1', 'hello')).resolves.toEqual({ roomId: 'room-1', messageId: 'm-1' });
    expect(sendDmMessage).toHaveBeenCalledTimes(1);
    expect(strict).not.toHaveBeenCalled();
    expect(lenient).not.toHaveBeenCalled();
  });
});
