# Fiscal calendars and forecasting (W4-7)

## Fiscal calendars
`PUT /fiscal/calendar` (REVENUE_ADMIN) generates `fiscal_period` rows (kinds `YEAR`, `QUARTER`, `PERIOD`):
- `STANDARD`: any start month; the year is named after the calendar year it **ends** in (FY2027 with an April start = Apr 2026 to Mar 2027). Quarters of 3 months, periods are months.
- `WEEKS`: 4-4-5, 4-5-4 or 5-4-4 retail calendars from a year start date (52 weeks; the 53rd week is not modelled).
- `CUSTOM`: explicit periods, validated for inversion and overlap.
Regeneration upserts on (kind, year, number), so quota rows keep their period id; stale periods are only dropped when unused. `GET /fiscal/periods`, `GET /fiscal/current?kind=`.

## Forecast
- Stage to category map (`PUT /forecast/settings`): defaults QUALIFICATION/DISCOVERY = Pipeline, PROPOSAL = Best case, NEGOTIATION = Commit, WON = Closed, LOST = omitted. Amount, close-date and owner fields are configurable.
- Categories are cumulative in the output (`forecast`): commit includes closed, best case includes commit, pipeline includes all. `own`, `rollup` and `adjusted` are the raw per-category sums.
- **Role rollup**: `role.parent_role_id` is the superior. A member's rollup is their own deals plus every role below theirs. Opportunities read through the records layer with the caller's permissions, so a viewer only forecasts what they can see.
- **Quotas**: `quota` standard object (USER, TEAM, TERRITORY; amount in minor units). A manager without a TEAM quota gets the sum of their descendants' user quotas (`quotaDerived`). Attainment = adjusted closed / quota.
- **Adjustments**: `POST /forecast/adjustments` (needs `FORECAST_ADJUST` and a role above the subject, or `REVENUE_ADMIN`) overrides one member's rolled-up category. Every change is a history row with the previous value; the latest wins.
- `GET /forecast?periodId=&view=role|territory`, `GET /forecast/drilldown`, `GET /forecast/adjustments`.

Limit: amounts are summed as given; multi-currency pipelines are not converted (use the S3 FX table in a later pass).
