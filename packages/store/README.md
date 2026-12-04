# @ghost/store

Shared Postgres access for `services/api` and `services/settlement`. HCS is the source of truth; these tables are a rebuildable cache. Schema lives in `schema.sql` (import its path via `@ghost/store/schema.sql`).

## Run

```bash
npm run build      # tsc to dist/
npm run typecheck
npm run lint
npm test           # vitest (schema and export checks, no database needed)
```

## Folder map

- `schema.sql`: tables, indexes and column ownership
- `src/types.ts`: `<Table>Row` interfaces matching `schema.sql` (bigint and numeric as string)
- `src/index.ts`: `createPool(url)` and the row types
- `src/rounds.ts`, `picks.ts`, `fortunes.ts`, `ledger.ts`, `cursor.ts`: repository functions, one module per table
- `src/migrate.ts`: applies `schema.sql`
- `dist/`: build output, what the `exports` map points at

## Add a module

1. Add the table to `schema.sql` and its `<Table>Row` interface to `src/types.ts`.
2. Create `src/<table>.ts` with the repository functions, taking `pool: Pool` as the first argument.
3. Add a `./<table>` entry to the `exports` map in `package.json`.
4. Write the writer's column set into `schema.sql` comments so ownership stays clear.
