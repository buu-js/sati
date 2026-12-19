# Software Architecture

This folder documents the architecture of `@buujs/sati-orm` from the source code. Start with `01-architecture-overview.md`, then read the system, component, dependency, integration, data, and decision sections.

The architecture is a layered library:

1. The schema layer defines tables and relations.
2. The runtime layer builds Kysely queries and runs them.
3. The migration layer turns schemas into SQL and files.
4. The CLI layer wraps the migration layer for shell use.
