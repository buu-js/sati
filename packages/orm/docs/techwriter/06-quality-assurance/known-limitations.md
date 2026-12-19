# Known Limitations

## Documentation limitations

- The package has no user interface. Deliverable 05, the Software User Manual, is omitted.
- The package has no HTTP API. `openapi.yaml` is omitted. Deliverable 04 documents the library and CLI surface instead.
- The repository has no CI workflow file or deployment manifest, so `08-build-deployment.md` describes the build scripts and package output only.
- The vendor guides in `docs/` describe package behavior but are not part of this analysis. The evidence in this package comes from `src/` and `test/`.

## Implementation limitations observed in source

- SQLite and D1 cannot alter a column type, nullability, or default in place. `diffSql` throws a clear error for those changes.
- SQLite and D1 cannot add or drop CHECK constraints in place. `diffSql` throws a clear error.
- Column renames are not detected. A rename reads as a drop plus an add.
- Cyclic foreign keys on Postgres in new tables may need manual ordering. The SQL generator emits trailing `ALTER TABLE` statements.
- D1 has no interactive transaction. `orm.transaction` runs the callback without a transaction. Use `batch` or `unit` for atomicity.
- `unit()` writes are deferred. Nested relation writes cannot be queued.
- `afterWrite` runs after the unit commits. A failure in `afterWrite` does not roll back the write.
- On D1, write hooks run inside the batch. Hook rows are available only after the batch commits.
- The runtime does not revalidate inputs with Zod at every call. Public types enforce shape at compile time.
- No environment variables configure the library. All configuration passes through function options.

## Open questions

- Whether the project intends additional CLI commands beyond `generate` and `migrate`.
- Whether the package plans to publish a formal support matrix for driver versions.
- Whether `combine` should reject duplicate table objects when the same object is passed under two names.

## Export status

See `documentation-audit.md` for the export and validation results.
