# Integration Architecture

## Database engines

The package integrates with three database engines through Kysely. The application supplies the Kysely instance.

| Engine | Dialect option | Transaction support | Atomic batch |
| --- | --- | --- | --- |
| Postgres | `"postgres"` (default) | `db.transaction()` | One transaction |
| SQLite | `"sqlite"` | `db.transaction()` | One transaction |
| Cloudflare D1 | `"d1"` | Callback runs without a transaction | `d1.batch()` |

The raw D1 binding is passed as `d1` in `createOrm`. `orm.batch` and writes on D1 require it.

## Driver ownership

The package does not import a database driver. The application installs and wires the driver through Kysely. Supported drivers documented by the package are `pg`, `postgres` with `kysely-postgres-js`, `better-sqlite3`, `@libsql/kysely-libsql`, and `kysely-d1`.

## Migration file integration

`nextMigrationFile` and `writeMigrationFile` write plain `.sql` files and a JSON snapshot beside each file. Any tool that runs ordered `.sql` files and splits them on `;` can apply them. The CLI wraps the same functions.

## CLI integration

The CLI imports the application schema module with dynamic `import()`. The schema module must export `schema` or a default export. The CLI needs no configuration file.

## External services

No external network service, identity provider, messaging system, payment system, or notification system is integrated.
