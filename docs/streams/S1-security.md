# S1: Security, identity and permissions (spec K1 admin parts, K2, K3)

## Off-limits in Twenty (Enterprise)
Twenty's implementations of these are commercially licensed. **Do not open** `twenty-server/src/engine/permissions/**`, `core-modules/sso/**`, `metadata-modules/{row-level-permission-predicate,related-record-path}/**`, or the front `settings/roles/role-permissions/rule-conditions/**` and `settings/security/components/sso/**`. Design them from this brief, the SAML/OIDC specs, and Salesforce's public docs on sharing rules, role hierarchy and permission sets.

## AGPL reference you may read
- `core-modules/{two-factor-authentication,user-session,api-key,approved-access-domain,workspace-invitation,impersonation,captcha,email-verification,domain}`
- `metadata-modules/{role,role-target,object-permission,permission-flag}`
- front `settings/{members,roles,security,workspace}` (skip any file with the Enterprise header)

## API deliverables (`apps/api/src/modules/{security,permissions,workspace}`)
1. **Invitations**: role-scoped, expire after 30 days, resend, revoke, a public invite link toggle, per-sender throttle. **Approved access domains**: verify by an emailed token, then users with that domain auto-join.
2. **Members**: list, change role, deactivate or remove; programme membership and skills; teams CRUD and team membership.
3. **2FA (TOTP)**: setup with an otpauth URI, verify, 10 backup codes, admin reset, enforce per tenant, and replay protection.
4. **WebAuthn/passkeys**: register and log in (`@simplewebauthn/server`).
5. **SMS OTP fallback** behind a `SmsSender` interface. Use a log driver in dev.
6. **Sessions**: list mine, revoke one, revoke others. Per-tenant session policy: idle timeout, absolute lifetime, and "require 2FA".
7. **API keys**: create (show the secret once), assign a role, set expiry, revoke. Add the API-key strategy to the `AuthStrategyRegistry`.
8. **Impersonation**: a workspace-level flag, the `IMPERSONATE` permission flag, a time-boxed impersonation session marked on the JWT, and an audit event (via outbox).
9. **SSO**:
   - SAML 2.0 (`@node-saml/node-saml`) and OIDC (`openid-client`), with several identity providers per tenant and a metadata XML import.
   - Domain-based IdP discovery on the login page.
   - Just-in-time member creation with a default role.
   - An `SSO_BYPASS` flag that lets chosen users skip SSO.
10. **IP allowlist** per tenant (CIDR list), enforced in TenantGuard, with an admin bypass for break-glass.
11. **Failed-login logging and lockout**: progressive delay, then a 15-minute lock after 10 failures.
12. **Password policy** per tenant: minimum length, complexity, history of the last 5, optional expiry.
13. **Permissions, extended**:
    - Full role CRUD with object and field permission editors and the permission flags list.
    - **Role hierarchy**: `parent_role_id`. Managers can read records owned by users in subordinate roles.
    - **Permission sets**: additive bundles assigned on top of a role.
    - **Row-level rules**: per role and object, an AND/OR predicate tree over fields. A value is a literal or `currentMember.<field>` (e.g. `owner = me`, `region = my region`). **Compile the rules into Postgres RLS**, using one helper function per tenant and object that reads `app.user_id`, `app.role_ids`, etc. Write the compiler and its tests carefully. Add isolation cases.
    - **Record sharing**: share a record with a member, team or role at none/read/edit/full access, recording the reason (owner, manual, rule). Enforce it in the same RLS predicate.
    - **Private records**: an object setting that limits records to their creator, plus manual shares.
    - **Related-record access paths**: a configured chain of up to 3 relations, e.g. access to a company grants access to its people.
14. **Workspace settings**: name, logo, slug, default locale, currency and time zone, trash retention, iframe-embed allowlist, custom domain (store the record and DNS verification instructions; TLS provisioning is a stub).

## Web deliverables (`apps/web/src/features/settings/{members,roles,security,workspace}`)
- **Settings pages**: Members (with invites), Teams, Roles (object and field matrix, flags, row-level rule builder, hierarchy tree), Security (2FA enforcement, password policy, session policy, IP allowlist, SSO providers, approved domains), Workspace (general).
- **Profile**: 2FA setup with a QR code, passkeys, sessions, API keys (under Developers).
- **Record page**: a "Share" side-panel page, registered with the side-panel host.
- **Login page**: SSO discovery, plus a 2FA and passkey step.

## Done when
- Every endpoint is tested.
- The RLS compiler has unit tests plus isolation-suite cases proving that rules, shares, hierarchy and private records are enforced by Postgres itself, using a raw query as `kasuwa_app`.
- The UI pages work end-to-end against the API.
