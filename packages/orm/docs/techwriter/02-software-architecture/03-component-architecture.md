# Component Architecture

## Components

| Component | Files | Responsibility | Interactions |
| --- | --- | --- | --- |
| Schema | `src/schema.ts` | Define tables, relations, and schema resolution | Consumed by runtime, migration, and CLI |
| Types | `src/types.ts` | Describe public API shapes | Consumed by runtime and user code |
| Column codec | `src/column.ts` | Type mapping, name mapping, value encoding | Used by runtime and SQL generator |
| Error mapping | `src/errors.ts` | Translate unique-constraint errors | Used by write pipeline |
| ORM factory | `src/runtime/index.ts` | Create models and shared operations | Calls model runtime and zod generator |
| Model runtime | `src/runtime/model/index.ts` | Reads, writes, nested create, unit queue | Calls where, include, aggregate, column, errors |
| Filter compiler | `src/runtime/model/where.ts` | Compile `where` and scope | Called by reads and writes |
| Relation loader | `src/runtime/model/include.ts` | Select columns, load relations, paginate | Called by `findMany` and `findOne` |
| Aggregates | `src/runtime/model/aggregate.ts` | Aggregate and group queries | Called by model methods |
| Generated Zod | `src/runtime/zod.ts` | Build validator objects | Attached to the ORM as `zod` |
| SQL generator | `src/migration/sql.ts` | DDL, diff, push, snapshot | Used by migration bridge and CLI |
| Migration bridge | `src/migration/bridge.ts` | File-based migration state | Calls SQL generator, used by CLI |
| CLI | `src/cli.ts` | Parse arguments and load schema | Calls migration bridge and SQL generator |

## Component interactions

```mermaid
flowchart TD
  createOrm --> createModel
  createOrm --> createZodSchema
  createModel --> loadRows
  createModel --> runAggregate
  createModel --> runGroupBy
  createModel --> writePipeline["write pipeline (createPlan, updatePlan, upsertPlan, removePlan, restorePlan, destroyPlan)"]
  loadRows --> applyWhere
  loadRows --> rowCodec
  writePipeline --> applyWhere
  writePipeline --> rowCodec
  writePipeline --> mapUniqueError
  applyWhere --> scopeOf
  applyWhere --> filterActive
  createOrm --> modelContext["ModelCtx"]
```
