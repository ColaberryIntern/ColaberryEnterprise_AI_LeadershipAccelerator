import { BOARD_TABLES, MISSING_TABLES_SQL, missingBoardTables, tableNamesFrom } from '../ensureBoardSchema';

/**
 * 2026-12-01: the board answered 503 in production although both tables existed. The readiness query read
 * `row.table_name` off rows the driver returned as bare strings (information_schema's sql_identifier domain), so every
 * table read as missing. These pin the cast and the tolerant parse.
 */
describe('board readiness check', () => {
  it('casts information_schema names to text in both the select and the filter', () => {
    expect(MISSING_TABLES_SQL).toContain('table_name::text AS table_name');
    expect(MISSING_TABLES_SQL).toContain('table_name::text IN (:names)');
  });

  it('reports nothing missing when both tables come back as objects', async () => {
    const q = jest.fn(async () => [{ table_name: 'board_signin_codes' }, { table_name: 'board_sessions' }]);
    await expect(missingBoardTables(q)).resolves.toEqual([]);
    expect(q).toHaveBeenCalledWith(MISSING_TABLES_SQL, [...BOARD_TABLES]);
  });

  it('reports nothing missing when the driver hands rows back as bare strings (the production failure)', async () => {
    await expect(missingBoardTables(async () => ['board_signin_codes', 'board_sessions'])).resolves.toEqual([]);
  });

  it('names exactly the table that is absent', async () => {
    await expect(missingBoardTables(async () => [{ table_name: 'board_sessions' }])).resolves.toEqual(['board_signin_codes']);
  });

  it('reports both missing on an empty result, and ignores junk rows', async () => {
    await expect(missingBoardTables(async () => [])).resolves.toEqual([...BOARD_TABLES]);
    expect(tableNamesFrom([{} as any, null as any, 'board_sessions'])).toEqual(new Set(['board_sessions']));
  });

  it('is stable on a second call (no state kept between checks)', async () => {
    const q = async () => [{ table_name: 'board_sessions' }];
    expect(await missingBoardTables(q)).toEqual(await missingBoardTables(q));
  });
});
