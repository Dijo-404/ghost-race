# @ghost/store

Shared Postgres access for `services/api` and `services/settlement`. HCS is the source of truth; these tables are a cache that the API indexer can rebuild from the Mirror Node. The schema is `schema.sql` (import its path as `@ghost/store/schema.sql`).

## Run and test

```bash
npm run build      # tsc -p tsconfig.build.json, output in dist/
npm run typecheck
npm run lint
npm test           # vitest run
```

The tests use an in-process Postgres (PGlite behind a local socket, `src/testing.ts`), so no database server is needed.

## Folder map

- `schema.sql`: tables, indexes and the column ownership comments. Tables: `rounds`, `picks`, `fortunes`, `ledger`, `cursor`, `kv`.
- `src/types.ts`: `<Table>Row` interfaces matching `schema.sql` (bigint and numeric as strings).
- `src/index.ts`: `createPool(url)` and the row types.
- `src/migrate.ts`: applies `schema.sql`. `services/api` calls it on start.
- `src/rounds.ts`, `picks.ts`, `fortunes.ts`, `ledger.ts`, `cursor.ts`, `kv.ts`: repository functions, one module per table. Each takes `pool: Pool` as its first argument.
- `src/testing.ts`: `startTestDb()` for tests.
- `dist/`: build output. The `exports` map points at it.

## Column ownership

Who writes which column is written as a comment in `schema.sql`. Read it before adding a writer. For example, `picks.hcs_seq` and `picks.ledger_seq` are set by settlement after the HCS publish, and the API inserts the row with them null.

## Add a module

1. Add the table to `schema.sql` (with its writer's column set in a comment) and its `<Table>Row` interface to `src/types.ts`.
2. Create `src/<table>.ts` with the repository functions, taking `pool: Pool` first.
3. Add a `./<table>` entry to the `exports` map in `package.json`.
4. Add `src/<table>.test.ts` against `startTestDb()`.
