# S8: Apps platform, SDK, CLI, marketplace, Zapier (spec K21 apps)

## What you may read
- **MIT, study freely** (still write your own; do not vendor): `twenty-sdk`, `twenty-client-sdk`, `twenty-cli`, `create-twenty-app`, `twenty-apps/**`, `twenty-shared/src/application/**`
- **AGPL**: server `core-modules/{application,sdk-client,tool-provider}`, `metadata-modules/{front-component,application-translation-catalog}`, `twenty-front-component-renderer`, front `applications/`, `marketplace/`, `front-components/`, `twenty-zapier`
- Skip any file with the Enterprise header (some application-manifest converters carry it).

## Deliverables
1. **Manifest format** (`@kasuwa/shared/app-manifest`, zod):
   - Each app declares, every item with a stable `universalId`:
     - objects, fields, views, page layouts and widgets, navigation items, command items
     - logic functions (with triggers: HTTP route, cron, record event, workflow action, AI tool)
     - roles and permission flags requested
     - app variables (typed, workspace or user scope, secret, required) and server variables
     - front components, skills, agents, messaging providers (for S6/S9 channel plug-ins), webhooks
     - translations
   - Lifecycle hooks: pre-install, post-install, uninstall, health check.
   - Billing metadata (free, recurring or metered price per unit).
2. **`packages/sdk` (`@kasuwa/sdk`)**: `define*()` helpers that produce the manifest, typed. A runtime API for logic functions: records client, key-value store, job queue, AI call, metering (`chargeCredits`), messaging ingest, timeline write.
3. **`packages/cli` (`kasuwa` binary)**:
   - `kasuwa app init | dev | build | apply | logs`, plus `kasuwa auth login` (OAuth device or PKCE flow against S7's OAuth server if it has merged, otherwise an API key).
   - `apply` diffs and syncs the manifest. Definitions removed locally are pruned remotely, with confirmation for destructive changes.
4. **Server `apps/api/src/modules/apps`**:
   - **Registry**: app registrations with versions and source type (npm, tarball, local).
   - **Lifecycle**: install, upgrade and uninstall per tenant, as async jobs with status. Manifest diff and apply uses the **universal-ID metadata sync** (ARCHITECTURE: every metadata row has `universal_id`).
   - **Permissions**: each app gets its own role (role target type `app`). The install screen shows the requested permissions.
   - **Runtime**: logic functions run in `isolated-vm` (share the sandbox runner with S5 if it has merged, otherwise build `core`-style in your module and note it). Health checks.
   - **Secrets**: app variables are stored encrypted.
   - **Marketplace catalogue**: synced from an npm registry search (keyword `kasuwa-app`) by cron, plus a local "bundled apps" list. Public listing endpoints. Featured apps.
   - **Paid apps**: a hook into S7's usage/credits for metered prices.
5. **Front components**: sandboxed rendering. An iframe (`sandbox`, srcdoc) runs the app bundle in a Web Worker; its UI is mirrored to the host with `@remote-dom/core` and an allow-list of host components from `@kasuwa/ui`. Hosted in S4's CUSTOM widget slot and as custom settings pages.
6. **Example apps** in `apps/examples/`: `hello-world` (an object, a view, a command and a function), and `last-contact` (computed "last contacted" fields from timeline events).
7. **Zapier app** (`apps/zapier`): API-key auth; a record trigger via REST hooks on `record.created|updated|deleted` for any object; a create/update/delete action for any object, with dynamic fields from metadata.
8. **Web** (`apps/web/src/features/{settings/apps,marketplace}`):
   - Installed apps: variables, permissions, logs, uninstall.
   - Marketplace: browse, detail, install with a permission review.
   - Developer: app registrations.

## Done when
- A manifest round-trip test passes: define → build → apply → modify → re-apply → uninstall.
- The example apps install in a test tenant and their function runs.
- Sandbox escape tests are in place (no `process` or network access beyond the allowlist).
- The Zapier app passes `zapier validate`, or at least its unit tests if the Zapier CLI cannot run offline.
