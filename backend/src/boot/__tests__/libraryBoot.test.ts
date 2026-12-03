jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
const mockBoardReady: boolean[] = [];
const mockBoard = { missing: [] as string[], fail: false };
jest.mock('../../routes/boardRoutes', () => ({ setBoardReady: (v: boolean) => mockBoardReady.push(v) }));
jest.mock('../../db/ensureBoardSchema', () => ({
  ensureBoardSchema: async () => { if (mockBoard.fail) throw new Error('board down'); },
  missingBoardTables: async () => mockBoard.missing,
}));
const mockLibrary = { ensureThrows: false, readiness: { ready: true, problems: [] as string[] } };
jest.mock('../../db/ensureLibrarySchema', () => ({
  ensureLibrarySchema: async () => { if (mockLibrary.ensureThrows) throw Object.assign(new Error('library ensure failed'), { name: 'SequelizeConnectionError' }); },
  libraryReadiness: async () => mockLibrary.readiness,
}));
import { startLibrary, libraryReady, libraryProblemsNow, setLibraryReady } from '../libraryBoot';
import { startBoard } from '../boardBoot';

// LB2.1: the Library starts after the board, with its own readiness, and never changes the board's.
describe('libraryBoot', () => {
  let err: jest.SpyInstance;
  beforeEach(() => { mockBoardReady.length = 0; mockBoard.missing = []; mockBoard.fail = false; mockLibrary.ensureThrows = false; mockLibrary.readiness = { ready: true, problems: [] }; err = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => err.mockRestore());

  test('before startup the Library is not ready, and says so', () => {
    setLibraryReady(false, ['the Library has not started yet']);
    expect([libraryReady(), libraryProblemsNow()]).toEqual([false, ['the Library has not started yet']]);
  });

  test('a healthy start: ready, no problems, nothing logged', async () => {
    await startLibrary();
    expect([libraryReady(), libraryProblemsNow()]).toEqual([true, []]);
    expect(err).not.toHaveBeenCalled();
  });

  test('a problem found: not ready, the problems kept and logged as a structured event, never thrown', async () => {
    mockLibrary.readiness = { ready: false, problems: ['index library_items_owner_name is missing'] };
    await expect(startLibrary()).resolves.toBeUndefined();
    expect([libraryReady(), libraryProblemsNow()]).toEqual([false, ['index library_items_owner_name is missing']]);
    expect(JSON.parse(err.mock.calls[0][0])).toMatchObject({ event: 'library_schema_not_ready', error_class: 'SchemaNotReady', context: { problems: ['index library_items_owner_name is missing'] } });
  });

  test('a startup that throws: not ready, logged with its error class, never thrown', async () => {
    mockLibrary.ensureThrows = true;
    await expect(startLibrary()).resolves.toBeUndefined();
    expect(libraryReady()).toBe(false);
    expect(libraryProblemsNow()[0]).toMatch(/^the Library could not start: library ensure failed/);
    expect(JSON.parse(err.mock.calls[0][0])).toMatchObject({ event: 'library_boot_failed', error_class: 'SequelizeConnectionError' });
  });

  test('the board starts the Library, and a broken Library never makes the board not ready', async () => {
    mockLibrary.readiness = { ready: false, problems: ['table library_items is missing'] };
    await startBoard();
    expect(mockBoardReady).toEqual([true]);
    expect(libraryReady()).toBe(false);
    mockLibrary.ensureThrows = true; mockBoardReady.length = 0;
    await startBoard();
    expect(mockBoardReady).toEqual([true]);
  });

  test('the Library still starts when the board itself is not ready (each has its own readiness)', async () => {
    mockBoard.missing = ['board_sessions'];
    await startBoard();
    expect(mockBoardReady).toEqual([false]);
    expect(libraryReady()).toBe(true);
    mockBoard.fail = true; mockBoardReady.length = 0;
    await startBoard();
    expect(mockBoardReady).toEqual([false]);
    expect(libraryReady()).toBe(true);
  });
});
