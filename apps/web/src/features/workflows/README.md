# Workflows web feature (S5)

Route contract: `api.ts` (header comment lists every REST route). Component tests mock it with MSW (`test-utils.tsx` helps: `renderWithApp`, `useAbsoluteFetch`).

## Mounting the Blueprint transition bar (S4 record page)

```tsx
import { BlueprintTransitionBar } from '@/features/workflows/blueprint-transition-bar';

<BlueprintTransitionBar
  object="opportunity"
  recordId={id}
  field="stage"                       // the gated select field
  optionLabels={{ qualified: 'Qualified' }}   // from field metadata options (optional)
  onChanged={refetchRecord}
/>
```
It renders nothing when the field has no valid next transitions. It calls `GET /records/:object/:id/transitions?field=` and moves the record with a plain `PATCH /records/:object/:id` (the server returns 422 + `errors[]` when gated).

## Pages (routes under `app/(app)/[tenant]/`)
`workflows`, `workflows/[id]`, `workflows/[id]/runs`, `approvals`, `settings/blueprint`, `settings/approvals`, `settings/developers/webhooks`, `settings/developers/functions`. Nav items and commands are registered in `register.ts`.
