# Data Architecture

## Data ownership

The application owns the database and its tables. The package defines table shapes from the schema and reads or writes rows through Kysely.

## Main entities

The package has no fixed domain entities. Entities are created by the application through `defineTable`. Common schema entities are:

| Entity | Meaning | Owner |
| --- | --- | --- |
| Table | One model in `combine` | Application schema |
| Column | One Zod field in `columns` | Application schema |
| Relation | A `many` or `one` link between two tables | Application schema |
| Index | A composite, expression, or partial index | Application schema |
| Check | A table-level SQL constraint | Application schema |
| Snapshot | Serialized schema state | Migration layer |
| Migration file | One `.sql` file and one `.json` snapshot | Application migration folder |
| `_sati_schema` | Journal row for `push` | Migration layer |

## Relationships

A relation has a parent table, a parent column (`from`), a child table, and a child column (`to`). `combine` resolves the referenced table object to a table name. The SQL generator emits a foreign key on the child table for each relation.

Composite primary keys and composite indexes are declared on the table model. Foreign key actions come from `onDelete` and `onUpdate`.

## Persistence

The package does not create a database. It executes SQL through Kysely. The table shape is defined by the schema. `push` creates the `_sati_schema` journal table if it is absent and stores a JSON snapshot in a single row with id `1`.

## Data flows

```mermaid
flowchart LR
  schema["OrmSchema"] --> snapshot["schemaSnapshot()"]
  snapshot --> diff["diffSql()"]
  snapshot --> journal["_sati_schema row"]
  diff --> sql["SQL statements"]
  sql --> db["Database"]
  sql --> files["NNNN_dialect.sql"]
  snapshot --> filesjson["NNNN_dialect.json"]
  orm["ORM reads and writes"] --> db
```

## Lifecycle

1. The application defines a schema.
2. `generateSql` emits full DDL.
3. `diffSql` emits changes from an old snapshot to a new schema.
4. `push` applies the diff to a live database and journals the new snapshot.
5. `nextMigrationFile` writes the next `.sql` and `.json` pair when the schema changed.

## Tenant isolation

Scope values are attached to an ORM instance. On reads, scope keys become an `AND` filter. On writes, scope keys are stamped into the row. On `upsert`, scope guards the conflict path. Scope keys absent from a table are ignored for that table.
