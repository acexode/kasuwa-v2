# Gamification (W4-7)

- **Metrics**: `won_amount`, `won_count`, `pipeline_created`, `deals_created`, `tasks_completed`. Leaderboards (`GET /gamification/leaderboard?metric=&period=today|week|month|quarter|year`) rank members with ties sharing a rank and zero scores omitted.
- Leaderboard totals are computed with a **system context** on purpose (a scoreboard compares everyone). Only per-member sums leave the service, never records.
- **Targets**: `gamification_target` (member or team-wide, metric, value, date range); `GET /gamification/me` shows progress and badges.
- **Badges**: `badge` standard object with `rule { metric, threshold, window }` (validated by a write hook). `evaluateBadges` (hourly cron, `POST /gamification/badges/evaluate`) awards each badge once per member and notifies them.
- **Contests**: `contest` standard object; create as draft, `POST /contests/:id/start`, standings live, then the cron freezes the top 10 into `winners` when `endsAt` passes. Status and results cannot be written directly.
- **Team TV**: `GET /gamification/tv` returns leaderboard, active contests and recent badges; web page `/revenue/gamification/tv` polls every 30 seconds.
