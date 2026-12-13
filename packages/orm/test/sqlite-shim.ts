import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite"

// node:sqlite's StatementSync lacks the `reader` flag Kysely's SqliteDriver
// uses to route reads vs writes. This shim infers it from the SQL.
type SqliteStatement = {
  reader: boolean
  all(parameters: readonly unknown[]): unknown[]
  run(parameters: readonly unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  iterate(parameters: readonly unknown[]): IterableIterator<unknown>
}

export function sqliteShim(path: string): { close(): void; prepare(sql: string): SqliteStatement } {
  const db = new DatabaseSync(path)
  return {
    close: () => db.close(),
    prepare: (sql: string): SqliteStatement => {
      const stmt: StatementSync = db.prepare(sql)
      const reader =
        sql.trimStart().toLowerCase().startsWith("select") ||
        /\breturning\b/i.test(sql)
      return {
        reader,
        all: (params) => stmt.all(...(params as SQLInputValue[])),
        run: (params) => stmt.run(...(params as SQLInputValue[])),
        iterate: (params) => stmt.iterate(...(params as SQLInputValue[]))
      }
    }
  }
}
