# API Documentation

`@buujs/sati-orm` is a TypeScript library and CLI. It exposes no HTTP endpoints, no RPC procedures, and no GraphQL schema. This folder documents the programmatic API surface and the CLI.

- `01-api-overview.md`: entries, conventions, and dialects.
- `02-authentication.md`: why authentication does not apply.
- `03-endpoint-reference.md`: every exported function, model method, ORM method, and CLI command.
- `04-request-response-schemas.md`: argument and result shapes.
- `05-error-handling.md`: error classes and thrown errors.
- `06-api-examples.md`: complete synthetic examples.
- `api-coverage.md`: coverage counts.

`openapi.yaml` is not generated because no interface in this package can be described as an OpenAPI operation.
