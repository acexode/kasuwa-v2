# compliance and privacy (W4-9)

Folders: `consent/` (see its README), `compliance/` (holds, retention, encryption admin, registers, certificates), `privacy/` (DSAR). One Nest module, `ComplianceModule` (global).

## Standard objects

`consentRecord`, `dndEntry`, `dsarRequest`, `retentionPolicy`, `legalHold`. They use the generic records API (list, views, permissions, audit). Business actions have their own routes. Existing tenants need `MetadataService.syncStandardObjects` once to receive them.

## Permission flags (appended)

`COMPLIANCE_ADMIN` (settings, DND, retention, encryption, registers, certificates), `DSAR_MANAGE`, `LEGAL_HOLD_MANAGE`. Admin has all of them.

## Legal hold

Scopes: one record, one person (also covers that person's notes, tasks, deals, timeline, files, consents), or a programme. A write hook (`w49-legal-hold`) rejects `delete` (soft and hard) with 422 on held records; the trash purge (`MaintenanceService.addPurgeGuard`), retention and DSAR erasure skip them. Place, release and blocked attempts go to `legal_hold_event` and the audit log. Holds cannot be deleted, only released with a reason.

## Retention

`retentionPolicy`: object, age field and days, optional filter, `DELETE` or `ANONYMISE` (all personal-data fields or a named list), optional programme. `POST /compliance/retention/policies/:id/run` with `{dryRun: true}` (default) previews matched, held and eligible records; `{dryRun:false}` acts (max 1000 per run) and issues a signed certificate. A worker (`w49-retention`) checks hourly and runs each tenant's active policies once per calendar day (`compliance_settings.last_retention_run`). `legalHold`, `retentionPolicy` and `dsarRequest` cannot be targeted.

## DSAR

`POST /privacy/dsar` computes the due date from the regime (NDPA 30 days; POPIA 30; Kenya DPA 7 access / 14 erasure) with tenant overrides in `dsarDays`. These figures are defaults to confirm with counsel. Identity must be verified before fulfilment. Access builds a ZIP (person, consent, notes, tasks, deals, timeline, messages, attachments and files, other records related to the person; encrypted fields decrypted) stored through the files service. Erasure anonymises (or deletes) the person, deletes notes and tasks that only concern them, redacts messages, deletes timeline rows and files, strips consent evidence, and keeps anything under legal hold; a person-level hold refuses the request (409). A certificate is issued either way.

## Certificates

`purge_certificate`: the body is hashed (SHA-256) and the hash signed with HMAC-SHA-256 under a key derived from `ENCRYPTION_KEY`. `GET /compliance/certificates/:id` re-verifies. Erasure certificates carry only a hash of the person id.

## Field-level encryption

`settings.encrypted` on a TEXT, EMAILS or PHONES field (`PUT /compliance/encrypted-fields/:object/:field`; refused for unique fields). Values: AES-256-GCM under a per-tenant data key (`tenant_data_key`, wrapped by `ENCRYPTION_KEY`), AAD `tenant/object.field`. Equality filters (`eq`, `neq`, `in`, `nin`) use an HMAC blind index (`encrypted_field_index`); other operators, sort and grouping are rejected with 400.

Changes in `core/` (all inert unless a field is marked encrypted):
- `crypto/field-encryption.service.ts` (new, provided by `CoreModule`).
- `records.service.ts`: encrypts in `prepare()`, indexes after insert/update, clears the index on destroy, rewrites encrypted filters before `compileFilter`, and decrypts in `strip()`/`list()` after the field-permission strip, emitting one `sensitive_field.viewed` event per record read.
- `maintenance.service.ts`: `addPurgeGuard()`.

Caveats: outbox events, timeline diffs, hooks' `before` and anything reading tables directly (search index, dedup, import/export raw SQL) see ciphertext, never plaintext. Unique and aggregate/sort on encrypted fields are unsupported.

## Registers

Cross-border transfers, sub-processors, DPIAs (three templates with risk scoring), DPA generator (NDPA, POPIA, Kenya DPA; versioned; the body hash is recorded and click-through acceptance must present that hash). Routes under `/compliance/registers/*`.
