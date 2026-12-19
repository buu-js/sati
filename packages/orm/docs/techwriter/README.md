# Technical Documentation

This folder contains the reverse-engineered documentation package for `@buujs/sati-orm`.

## Package metadata

| Field | Value |
| --- | --- |
| Package | `@buujs/sati-orm` |
| Version | `0.1.0-beta.11` |
| Source revision | `2b85af41e9a92369b84d5c88cca9b29b42b0d942` |
| Branch | Current working tree |
| Generation date | 2026-12-19 |
| Analysis mode | Small repository, 26 source files |
| Voice | voice-pack, ASD-STE100 style rules |

## Deliverables

| Folder | Contents |
| --- | --- |
| `01-project-technical-documentation/` | Project overview, stack, structure, codebase, modules, configuration, setup, build |
| `02-software-architecture/` | Architecture overview, system, component, dependencies, integration, data, decisions |
| `03-architecture-diagrams/` | Mermaid diagrams and `diagram-index.md` |
| `04-api-documentation/` | Library and CLI API reference, schemas, errors, examples, coverage |
| `06-quality-assurance/` | Evidence inventory, coverage report, known limitations, audit |
| `07-user-acceptance-testing/` | Acceptance test cases in one fillable table |
| `exports/` | Generated HTML and DOCX exports |

## Omitted deliverables

| Deliverable | Reason |
| --- | --- |
| `05-software-user-manual/` | The package has no user interface, no screens, and no graphical application |
| `04-api-documentation/openapi.yaml` | The package has no HTTP interface. OpenAPI would invent operations that do not exist. |

## Canonical source

Markdown and `.mmd` files are the source. HTML and DOCX files in `exports/` are generated and must not be edited by hand.

## Reading order

1. `01-project-technical-documentation/01-project-overview.md`
2. `02-software-architecture/01-architecture-overview.md`
3. `03-architecture-diagrams/diagram-index.md`
4. `04-api-documentation/01-api-overview.md`
5. `07-user-acceptance-testing/uat-test-cases.md`
6. `06-quality-assurance/evidence-inventory.md`
