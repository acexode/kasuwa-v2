# S3: Data model, formulas, validation, search, dedup, GraphQL (spec K4, K21 API parts)

## Off-limits in Twenty (Enterprise)
Do **not** open `metadata-modules/validation-rule/**`, `flat-validation-rule/**`, `twenty-orm/utils/validate-records-against-validation-rules.util.ts`, or any file with the Enterprise header. Design validation rules from Salesforce's public validation-rule docs.

## AGPL reference you may read
- `metadata-modules/{object-metadata,field-metadata,formula-field,search-field-metadata,metadata-translation,index-metadata}`, `core-modules/{stored-formula-field,search,record-crud,workspace-data-export}`
- `api/graphql/workspace-schema-builder`, `api/utils/build-duplicate-conditions.util.ts`, `api/common/common-query-runners` (the merge runner)
- `twenty-shared/src/expression/*` (MIT), front `settings/data-model`

## API deliverables (`apps/api/src/modules/{metadata-advanced,formula,validation,search,graphql,dedup}`)
1. **Data model admin**: complete field-type support for create, update, delete and deactivate.
   - SELECT/MULTI_SELECT option management (add, rename, recolour, reorder, delete with remapping).
   - Relation fields (1-n, plus **native many-to-many** that auto-creates its junction), morph relations.
   - Unique, required and default settings.
   - Indexes: mark a field filterable, which creates an expression index.
   - Label identifier field. Object icon and description.
   - **Record types** (picklist subsets per type).
2. **Expression language** in `@kasuwa/shared/expression`:
   - Parser to AST, type checker against field metadata, evaluator in TypeScript, and compiler to parameterised SQL.
   - Functions: IF, CASE, AND/OR/NOT, ISBLANK, COALESCE, CONCAT, UPPER, LOWER, LEN, LEFT, RIGHT, CONTAINS, TEXT, VALUE, ROUND, CEIL, FLOOR, ABS, MIN, MAX, TODAY, NOW, DATEADD, DATEDIFF, DATETRUNC, DATEPART, BUSINESSDAYS, CURRENCYCONVERT (dated FX; see item 8), and relation lookups `account.name`.
   - Reference `PRIOR(field)` to get the previous value, for validation rules.
3. **Formula fields** (type FORMULA, with a result type):
   - Mode QUERY_TIME (compiled to SQL in reads) or STORED.
   - STORED values are recomputed by a debounced, batched job on dependency change, including across relations.
   - **Rollup fields**: count, sum, avg, min, max over a child relation with an optional filter.
4. **Validation rules**: per object, an expression that must evaluate true, plus an error message and an optional error field. Active toggle. Enforced on create, update and batch writes in the records write path (add a pre-write hook point to the foundation records service, additively). Can reference `PRIOR()` for transition rules.
5. **Duplicate detection and merge**:
   - Per-object duplicate criteria (field combinations).
   - **Fuzzy matching**: normalised E.164 phones, lower-cased emails, a phonetic or trigram name match (`pg_trgm`).
   - `POST /records/:object/duplicates`, a dedup-on-create warning API, and `POST /records/:object/merge`. Merge takes a field-priority map, re-parents relations, unions notes, tasks and attachments, and writes a timeline entry.
6. **Search**:
   - A `tsvector` generated column (or trigger) per searchable object over configured fields, plus `pg_trgm` for fuzzy matching.
   - `GET /search?q=` across objects with ranking, permission-aware, limited to the programme.
   - Searchable fields are configurable per object. Plug the results into the web ⌘K search provider.
7. **GraphQL API** (graphql-yoga mounted in Nest at `/api/graphql`):
   - The schema is generated per tenant from metadata and cached by metadata version.
   - Operations: findOne, findMany (filter, sort, cursor), create/update/delete/restore (one and many), aggregate/groupBy, and merge.
   - Same permission enforcement as REST.
   - **OpenAPI per tenant** that describes custom objects too.
8. **FX** (needed by CURRENCYCONVERT and by K6 later):
   - `fx_rate(date, base, quote, rate, source)`, a corporate currency per tenant, and a manual rates admin API.
   - Rate provider interface, with a stub driver.
9. **Metadata translations**: per-locale overrides for object, field, option, view and layout labels, applied in metadata responses by the caller's locale.
10. **Workspace data export**: a ZIP of per-object CSV files plus `manifest.json`, built as an admin job.
11. **Extra field types**: AUTO_NUMBER (prefix plus a per-tenant sequence), DURATION, GEOLOCATION, plus NG_ADDRESS settings (state/LGA reference data in a seed table, and a landmark line).

## Web deliverables (`apps/web/src/features/settings/data-model`)
- **Objects list**: create a custom object, edit or deactivate.
- **Object detail**: fields list, field create/edit wizard per type (including options editor, relation picker, formula editor with autocomplete and live validation, rollup config), validation rules editor with a test-against-record preview, duplicate criteria, search fields, translations tab, record types.
- **⌘K global search provider** registration.

## Done when
- The expression language has extensive unit tests (parse, typecheck, evaluate and SQL-compile parity on the same fixtures).
- API tests cover formulas, rollups, validation enforcement, merge, search, and GraphQL CRUD plus permissions.
- The isolation suite covers search and GraphQL.
