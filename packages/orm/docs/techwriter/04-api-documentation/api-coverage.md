# API Coverage

## Summary

| Metric | Count |
| --- | --- |
| HTTP operations discovered | 0 |
| HTTP operations documented | 0 |
| Library functions and methods documented | 36 |
| CLI commands documented | 2 |
| Interface types not covered by OpenAPI | All, because the package has no HTTP interface |
| OpenAPI document generated | No |

## Coverage by entry point

| Entry | Discovered | Documented | Not documented |
| --- | --- | --- | --- |
| Root schema helpers | 6 | 6 | 0 |
| Runtime factory and zod | 2 | 2 | 0 |
| ORM shared methods | 5 | 5 | 0 |
| Model read methods | 5 | 5 | 0 |
| Model write methods | 7 | 7 | 0 |
| Migration functions | 8 | 8 | 0 |
| CLI commands | 2 | 2 | 0 |

## Why OpenAPI is omitted

OpenAPI describes HTTP operations. This package exports TypeScript functions, types, and a CLI. It has no path, method, request body, or HTTP status code to describe. An OpenAPI file would invent an interface that does not exist.

## Incomplete schemas

None for the documented library surface. Full generic type aliases are declared in `src/types.ts`. The API reference summarizes them and points to the source for exact generics.

## Unresolved authentication requirements

None. The package has no authentication layer.
