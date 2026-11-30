# Cross-module wiring (W3-A2)

`WiringModule` is global and is imported by `AppsModule` (last in `FEATURE_MODULES`). It binds the ports each stream declared to the stream that implements them, registers S6 triggers/actions in S5, and runs the S7 crons.

| Port (owner) | Implementation | File |
|---|---|---|
| `S5_MAILER_PORT` (S5) | S6 `MAILER` | `ports.ts` `WorkflowMailerPort` |
| `S5_NOTIFICATION_PORT` (S5) | S4 `NotificationService` | `WorkflowNotificationPort` |
| `S5_AI_PORT` (S5) | S7 `AiAssistService` (`ai.agent`, `ai.classify`) | `WorkflowAiPort` |
| `EMAIL_CHANNEL` (S4) | S6 `TransactionalMail` | `NotificationEmailChannel` |
| `FILE_RESOLVER` (S6) | S4 `FilesService.read` | `FilesResolver` |
| `WORKFLOW_PORT`, `VIEWS_PORT` (S7) | S5 `WorkflowsService`, S2 `ViewService` | `AgentWorkflowPort`, `AgentViewsPort` |
| S2 `MAILER`, S1 `Mailer` | S6 `MAILER` (factory in their modules) | `common/s2-common.module.ts`, `security/security.module.ts` |
| `APPS_BILLING_PORT`, `APPS_AI_PORT`, `APPS_MESSAGING_PORT` (S8) | S7 `UsageService`, S7 `AiGateway`, S6 `ImportService` | `apps/billing-port.ts`, `ports.ts` |
| `APPS_COLLECTION_HANDLERS` views/layouts/navigation/commands (S8) | S2/S4 services via `*InTx` methods | `apps/sync/ui-collections.ts` |

Tests: `wiring.int.test.ts` has one test per row.
