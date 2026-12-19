# Error Handling

The package does not implement HTTP status codes. Errors surface as thrown JavaScript errors.

## Typed error

| Error | Source | When |
| --- | --- | --- |
| `UniqueViolation` | `src/errors.ts` | A write violates a unique constraint on Postgres, SQLite, or D1 |

`UniqueViolation` has `name: "UniqueViolation"` and `kind: "UniqueViolation"`. It keeps the original error in `cause`.

## Error translation

`mapUniqueError` runs in the write pipeline. It detects:

- Postgres error code `23505`
- Message matching `UNIQUE constraint failed`
- Message matching `duplicate key value violates unique constraint`

It rethrows every other error unchanged.

## Thrown runtime errors

| Condition | Message or result |
| --- | --- |
| `orm.batch()` on D1 without the `d1` option | Error that asks for the raw binding |
| D1 model write without the `d1` option | Error that asks for the raw binding |
| `orm.batch()` outside D1 with a prepared statement | Error that says Kysely queries are required |
| `remove` or `restore` on a table with soft delete disabled | Error from `requireSoftDelete` |
| Schema changing a column type, nullability, default, or check on SQLite or D1 | Error that says a table rebuild is required |

## CLI exit codes

| Code | Meaning |
| --- | --- |
| `0` | Command succeeded |
| `1` | Runtime failure, such as a missing schema module or unknown command |
| `2` | Usage error, such as an unknown flag or missing flag value |

The CLI prints an error line and, for usage errors, a help hint.
