# Diagram Index

| Diagram | File | Shows | Source modules |
| --- | --- | --- | --- |
| C4 Context | `01-c4-context.mmd` | Users, package, CLI, databases, migration files | `src/index.ts`, `src/cli.ts`, `src/migration/` |
| C4 Container | `02-c4-container.mmd` | Package entries and external components | `package.json`, `src/index.ts`, `src/migration/index.ts`, `src/cli.ts` |
| Component diagram | `03-component-diagram.mmd` | Internal modules and dependencies | `src/schema.ts`, `src/runtime/`, `src/migration/`, `src/column.ts`, `src/errors.ts` |
| Schema metadata ERD | `04-database-erd.mmd` | Schema metadata types and snapshot structure | `src/schema.ts`, `src/migration/sql.ts`, `src/migration/bridge.ts` |
| Data flow | `05-data-flow.mmd` | Schema to query, DDL, file, and database flows | `src/runtime/`, `src/migration/` |
| Sequence diagrams | `06-sequence-diagrams.mmd` | `findMany` with include, nested create with hooks, CLI migrate | `src/runtime/model/include.ts`, `src/runtime/model/index.ts`, `src/cli.ts` |
| Developer flow | `07-user-flow.mmd` | From install and schema definition to query, write, and migration | `README.md`, `src/schema.ts`, `src/runtime/index.ts`, `src/cli.ts` |
| Activity diagrams | `08-activity-diagrams.mmd` | Write pipeline and schema change decisions | `src/runtime/model/index.ts`, `src/migration/sql.ts` |

## Notes

The package has no fixed application database schema. The ERD shows the schema metadata and snapshot model, which is the only database-adjacent structure defined by this package.

The package has no graphical user interface. The user flow diagram shows the developer workflow, not screen navigation.
