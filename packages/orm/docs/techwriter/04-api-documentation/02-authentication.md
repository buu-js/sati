# Authentication

This package has no authentication mechanism. It exposes no network interface, so there is no token, session, role, or permission system.

Data access is controlled by:

- The Kysely instance passed to `createOrm`. The caller owns its credentials.
- The `scope` option and `withScope`. Scope values filter reads and stamp writes. Scope is an isolation mechanism, not authentication.
- Database permissions on the driver connection.

No public or protected endpoint exists in this package.
