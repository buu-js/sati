# Request and Response Schemas

There are no HTTP request or response bodies. The tables below describe the TypeScript argument and result shapes.

## Query arguments

### `FindManyArgs`

| Field | Type | Required | Behavior |
| --- | --- | --- | --- |
| `select` | `SelectArg` | No | Narrows root columns and may pick relations |
| `where` | `WhereArg` | No | Filters rows |
| `include` | `IncludeArg` | No | Adds relations to the result |
| `orderBy` | Column or column list with `asc` or `desc` | No | Sorts rows. Later entries break ties. |
| `distinct` | Column name or list | No | Deduplicates by the listed columns |
| `cursor` | Partial row | No | Keyset cursor. Fields must also appear in `orderBy`. |
| `includeDeleted` | Boolean | No | Includes soft-deleted rows |
| `limit` | Number | No | Limits result size |
| `offset` | Number | No | Skips rows |

### `WhereArg`

| Field | Type | Behavior |
| --- | --- | --- |
| Any column | Value or `FilterOps` | Applies equality or the listed operators |
| Any relation | `{ some?, every?, none? }` | Tests related rows with an EXISTS subquery |
| `AND` | `WhereArg` or list | All conditions match |
| `OR` | `WhereArg` or list | Any condition matches |
| `NOT` | `WhereArg` or list | Negates the condition |

### `FilterOps`

| Operator | Applies to | Behavior |
| --- | --- | --- |
| `equals`, `not` | All columns | Equality or inequality. `null` uses `IS NULL` or `IS NOT NULL`. |
| `in`, `notIn` | All columns | Membership |
| `gt`, `gte`, `lt`, `lte` | All columns | Comparison |
| `contains`, `startsWith`, `endsWith` | String columns | Literal substring or prefix match. Wildcard characters are escaped. |
| `like` | String columns | Raw SQL LIKE pattern |
| `has`, `hasEvery`, `hasSome` | Array columns | Element, all-elements, or any-element match |

## Write arguments

### Nested create

| Field | Applies to | Behavior |
| --- | --- | --- |
| `create` | `many` and `one` | Creates child rows and fills the foreign key |
| `createMany` | `many` | Bulk-inserts children. No nested relations inside this list. |
| `connect` | `many` and `one` | Re-parents existing rows by matching a filter |
| `disconnect` | `many` and `one` | Sets the foreign key to null for matching children |
| `disconnectAll` | `many` | Sets the foreign key to null for all children |

### Update field

A field is either a plain column value or an object with one or more of `increment`, `decrement`, `multiply`, and `divide`.

## Result shapes

| Method | Result |
| --- | --- |
| `findMany` | Array of rows. `select` narrows columns. `include` adds relation fields. |
| `findOne` | A row or `null`. |
| `count` | Number |
| `aggregate` | Object with `_count`, `_sum`, `_avg`, `_min`, and `_max` groups when requested |
| `groupBy` | Array of objects with group columns and requested aggregate groups |
| `create` | Row, including nested children when created |
| `createMany` | Row array |
| `update` | Row array |
| `upsert` | Row or `undefined` |
| `remove`, `restore`, `destroy` | Row array |
| `unit.commit()` | Array of row arrays, one entry per queued write, in queue order |
| `batch` | Array of engine-specific results, typed as `unknown[]` |

## Migration result shapes

| Symbol | Result |
| --- | --- |
| `generateSql` | SQL string |
| `diffSql` | SQL string of statements joined by `;\n\n` |
| `push` | Array of executed statement strings |
| `schemaSnapshot` | `SchemaSnapshot` object |
| `readMigrationFolder` | `{ names: string[], snapshot: SchemaSnapshot }` |
| `nextMigrationFile` | `MigrationFile` or `null` |

`MigrationFile` has `name`, `sql`, and `snapshot`.
