# W4-10: documents, e-signature, buttons, check-ins, map, sandboxes

One Nest module, `DocumentsModule` (`documents.module.ts`), registered in `modules/index.ts`. It imports `S4Module` (files, timeline), `WorkflowsModule` and `ViewsModule`.
Code lives in `modules/{documents,esign,buttons,checkins,sandboxes}/`. Migrations: `20261130100100_w410_documents_esign.sql`, `20261130100200_w410_field_extras.sql`.

## DOCUMENT_PORT (for W4-2)

```ts
import { DOCUMENT_PORT, type DocumentPort } from '../documents/port';   // or declare the same registry symbol yourself
// DOCUMENT_PORT === Symbol.for('kasuwa.DOCUMENT_PORT'), so a consumer needs no import of this module:
//   @Inject(Symbol.for('kasuwa.DOCUMENT_PORT')) private readonly documents?: DocumentPort
```

| Method | Behaviour |
|---|---|
| `renderPdf(ctx, { templateId \| template, object?, recordId?, data?, fileName?, folderId? })` | Merges a stored template (object `documentTemplate`) or an inline body (`{ blocks }`) with the record and `data` (e.g. `{ lines: [...] }`), renders a PDF, stores it through the S4 files service (attached to the record when `object`+`recordId` are given) and files it in the library. Returns `{ fileId, libraryItemId, name, pages, sha256, missingFields }`. |
| `sendForSignature(ctx, { fileId, name, signers, target?, requireOtp?, signingOrder?, isProposal?, send? })` | Creates an envelope from an existing PDF (signature and date fields are placed at the bottom of the last page for each signer) and sends it (default). Returns `{ envelopeId, status }`. |

The structural types are exported from `port.ts`; copy them if you prefer not to import. Until the module is merged, a consumer must treat a missing provider as "documents not configured" (use `@Optional()`).

## Documents

- Templates are records of the standard object `documentTemplate`: `{ name, targetObject, body: { blocks }, isActive }`. Blocks: `heading`, `paragraph`, `table` (repeating rows from an array path such as `lines`, with footer rows), `pagebreak`, `signature` (an anchor used to auto-place e-sign fields by `role`).
- Merge fields: `{{path}}` or `{{path|format}}` with formats `date`, `number[:digits]`, `upper`, `lower`; money values `{ amountMinor, currencyCode }`, names and addresses render readably. The record's fields are at the root, the record also under `record`, one hop of relations by relation name (`company`), `user.name` and `today`. Missing fields render empty and are returned as `missing`.
- PDF uses `pdf-lib` standard fonts, so characters outside WinAnsi are transliterated (the naira sign becomes `NGN `) or replaced by `?`. DOCX uses `docx` and keeps Unicode. Embedding a Unicode font for PDF is a follow-up.
- Routes: `POST /documents/generate`, `POST /documents/preview`, `POST /documents/templates/validate`, `GET /documents/templates/:id/fields`; library under `/documents/library/{folders,items}` (folders, move, record links, download URL). Library items are tenant data with the usual RLS and programme scoping.

## E-signature

- Envelope = standard object `esignEnvelope` (read through the records API; the records API cannot create it, change its status/files, or delete a sent/completed one). Create and drive it with `/esign/envelopes` (`POST`, `GET`, `:id`, `send`, `remind`, `void`, `audit`, `tracking`, `downloads`). Needs the new flag `ESIGN_SEND`.
- Signers get an emailed link `WEB_URL/sign/<token>`. The token is `base64url(tenant:signer).hmac` (`ESIGN_SECRET`, falling back to `ENCRYPTION_KEY`), so the public routes under `/public/sign/:token/...` need no session and cannot reach another tenant. They are on the isolation PUBLIC list.
- Order: sequential by default (`order` per signer; equal numbers sign in parallel). The next group is emailed when the previous group has signed.
- OTP (`requireOtp`): six digits by email, 10 minute expiry, 5 attempts, 5 sends per hour, valid 1 hour once verified.
- Signature capture: typed (rendered in an italic face) or drawn (PNG data URL, 60 KB cap). Fields: `SIGNATURE`, `INITIALS`, `DATE`, `TEXT`, positioned as fractions of the page.
- Completion stamps the fields onto the PDF, stores the signed PDF and a certificate PDF (signers, IPs, user agents, timestamps, SHA-256 of the original and signed files, audit chain head), emails the signed copy to every signer and emits `document.signed`.
- Audit trail (`esign_event`): append-only hash chain (each row commits to the previous hash).
- Events (outbox): `document.sent`, `document.viewed`, `document.signer_signed`, `document.signed`, `document.declined`, `document.voided`. Workflow trigger `ext.document` (`settings.event`) and action `ext.generate_document` are registered. Timeline types `esign.sent|viewed|declined|completed`.
- Proposal tracking: first open, view count, and time on the document (a beacon adds at most 120 s per call) per signer, from `GET /esign/envelopes/:id/tracking`.

## Custom buttons

Definitions are records of `customButton` (`{ name, targetObject, placement RECORD|LIST|BOTH, actionType URL|WORKFLOW|FUNCTION, urlTemplate, workflowId, functionName, visibilityExpression, confirmMessage }`). `GET /buttons?object=&placement=&recordId=` returns the buttons visible to the caller (expression evaluated server-side against the record plus `user.id|memberId|name`; errors hide the button). `POST /buttons/:id/run` re-checks visibility, then returns the merged URL (values URL-encoded, only http(s)/mailto/tel/path allowed), starts the workflow (manual trigger) or invokes the logic function.

## Check-in and map

`POST /check-ins` (object, id, location `{lat,lng,accuracy?}`, optional `photoFileId`, `note`) records a visit with the distance from the record's own location (first GEOLOCATION field, else the ADDRESS `lat`/`lng`); one open check-in per member. `POST /check-ins/:id/check-out`, `GET /check-ins/open`, `GET /check-ins/history`. `GET /map/points?object=` returns records with coordinates (records engine permissions apply); `POST /map/route` orders up to 100 stops (nearest neighbour plus 2-opt, straight-line distances). View type `MAP` is allowed in `views` (setting `mapField`).

## Sandboxes and config deployment

`GET /sandboxes/export` produces a `kasuwa-config/1` manifest: custom objects and fields and custom fields on other objects use the S8 manifest item schemas (`universalId` on every item); shared views, active workflows and editable roles follow the same style. `POST /sandboxes` stores an imported manifest and returns the diff against this tenant; `POST /sandboxes/:id/preview` re-diffs; `POST /sandboxes/:id/deploy` applies creates and updates (never deletes) and stamps the source `universalId`s so the two tenants then match. Optional masked sample records (`?sampleObjects=company,person`) replace names, emails, phones, addresses and links and are only loaded into empty objects. Page layouts are not part of the manifest yet. Needs the new flag `SANDBOX_MANAGE`.
