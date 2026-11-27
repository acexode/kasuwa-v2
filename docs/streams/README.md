# Workstreams

The goal is **Twenty feature parity** (`kasuwa-feature-spec.md`, every ✅/🔒/◐ row), built on the contracts in `docs/ARCHITECTURE.md`.

## Wave 1: foundation (run in parallel)

| Stream | Owns | Brief |
|---|---|---|
| **S0-api**: platform foundation | `packages/shared/**`, `apps/api/**` (all of it in wave 1), `db/migrations/*_s0_*`, `scripts/**` | [S0-api.md](S0-api.md) |
| **S0-web**: web shell and UI kit | `packages/ui/**`, `apps/web/**` | [S0-web.md](S0-web.md) |

## Wave 2: feature parity (starts after wave 1 is merged to `dev`)

| Stream | Spec modules | Owns (API: `apps/api/src/modules/…`; web: `apps/web/src/features/…`) |
|---|---|---|
| S1 Security and permissions | K1 (admin parts), K2, K3 | `security/`, `permissions/`, `workspace/`; web `settings/{members,roles,security,workspace}` |
| S2 Views, dashboards, import/export | K16, K22 | `views/`, `dashboards/`, `import-export/`; web `views/`, `dashboards/`, `import/` |
| S3 Data model and APIs | K4, K21 (API parts) | `metadata-advanced/`, `formula/`, `validation/`, `search/`, `graphql/`, `dedup/`; web `settings/data-model` |
| S4 Record page, layouts, activities | K7 (notes, tasks, files, timeline), K17, K26 | `layouts/`, `navigation/`, `activities/`, `files/`, `notifications/`; web `record-page/`, `layouts/`, `activities/`, `navigation/` |
| S5 Workflows and automation | K15, K5 (stage gating), webhooks, logic functions | `workflows/`, `webhooks/`, `logic-functions/`, `approvals/`; web `workflows/`, `settings/developers` |
| S6 Email, calendar, campaigns | K8, K7 (calendar), K11 (email campaigns) | `messaging/`, `calendar/`, `campaigns/`, `connected-accounts/`; web `email/`, `calendar/`, `campaigns/`, `settings/accounts` |
| S7 AI, usage and audit | K18, K23 (credits and limits), K24 | `ai/`, `mcp/`, `usage/`, `audit/`; web `ai/`, `settings/{ai,usage,audit}` |
| S8 Apps platform | K21 (apps, SDK, CLI, marketplace), Zapier | `packages/sdk/`, `packages/cli/`, `apps/api/src/modules/apps/`; web `settings/apps/`, `marketplace/` |

Briefs: [S1](S1-security.md) · [S2](S2-views.md) · [S3](S3-data-model.md) · [S4](S4-record-page.md) · [S5](S5-workflows.md) · [S6](S6-email.md) · [S7](S7-ai.md) · [S8](S8-apps.md). Each brief gets a "Foundation APIs" note added once wave 1 merges.
