# Territories (W4-7)

Territory models, a rule-based hierarchy, automatic account assignment and member roles per territory.

## Data
- `territoryModel` and `territory` are **standard objects** (generic records API, views, permissions apply). One model may be `ACTIVE` (unique index); the rest are `PLANNING` or `ARCHIVED`.
- `territory.criteria` is a filter-DSL document evaluated against the account record, e.g. `{ "address.state": { "in": ["Lagos"] } }`. An empty rule never matches.
- `territory_assignment` (object, record, territory, source `RULE|MANUAL`) and `territory_member` (member, role) are internal tables with RLS.

## Behaviour
- **Most specific wins**: if a territory and one of its descendants both match, the account is placed in the descendant and rolls up through the hierarchy. Sibling matches are all kept.
- **Followers**: contacts (`person.companyId`) and opportunities (`opportunity.companyId`) take their account's territories.
- **Triggers**: `POST /territory-models/:id/activate` (archives the previous active model and re-runs), `POST /territory-models/:id/reassign[?dryRun=true]` (also works on planning models for what-if), and `@OnKasuwaEvent` handlers on company/person/opportunity create and update.
- Re-runs read accounts through the records layer with the caller's permissions: accounts the caller cannot read are not evaluated or changed. `MANUAL` assignments are never touched.
- Write hooks reject cycles, cross-model parents, malformed rules and direct `status: ACTIVE` writes.

## Routes
`POST /territory-models/:id/{activate,clone,reassign}`, `GET /territories/summary/:modelId`, `GET|PUT|DELETE /territories/:id/members[/:memberId]`, `GET /records/:object/:id/territories`, `PUT|DELETE /records/:object/:id/territories/:territoryId`. Admin routes need `REVENUE_ADMIN`.

## TERRITORY_PORT (provided)
Token `TERRITORY_PORT` from `ports.ts`; exported by `TerritoriesModule`.

```ts
resolve(ctx, { object, id?, record? }): Promise<{ territoryId, name, path: string[], members: { memberId, role }[] }[]>
members(ctx, territoryId): Promise<{ memberId, role }[]>
```
`resolve` accepts an **unsaved** record (a lead): flat `country`/`state`/`city`/`companySize` fields are mapped onto the account shape the rules use. Empty array means no match or no active model; consumers (W4-1 assignment method "territory") must then fall through, never pick a wildcard owner. Wave 5 binds W4-1's own token to this provider.
