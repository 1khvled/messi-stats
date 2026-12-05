# AGENTS.md

## Scheduling: GitHub Actions today

| Workflow | Cron | What it does |
|---|---|---|
| `daily-scraper.yml` | `*/30 * * * *` | `npm ci` -> 5 scraper scripts -> `npm run build` + audits -> commit & push |
| `gsc-sync.yml` | `15 8 * * *` | Google Search Console telemetry + EU deals -> commit |

This repository is **public**, so Actions minutes are free and GitHub's own cron is firing
normally (verified 2026-12-05: the latest runs are `schedule` events, not manual dispatches).
**Nothing here needs to move to AWS today.**

## The trigger-only AWS pattern used elsewhere in this account

When a schedule has to leave GitHub (cron unreliable, or a private repo blocked by billing),
the established pattern is **trigger-only**: AWS does not run the job, it only pings GitHub.

    EventBridge Scheduler (eu-north-1)
        -> Lambda <repo>-trigger   (python3.12, 128 MB, 30 s)
             - reads a GitHub token from Secrets Manager
             - GET  /repos/{repo}/actions/workflows/{wf}/runs?per_page=1
               and SKIPS when a run is queued / in_progress / waiting / requested / pending
             - POST /repos/{repo}/actions/workflows/{wf}/dispatches  {"ref":"main"}
        -> GitHub Actions executes the workflow unchanged

Live examples (resource names only):

| Lambda | Schedule | Target workflow |
|---|---|---|
| `dealscout-trigger` | `rate(3 minutes)` | `bot_cron.yml` (dealscout-telegram-deals) |
| `koora-trigger` | `cron(0/5 * * * ? *)` | `telegram-news.yml` (koora-clean) |

A different shape is used when the job runs longer than Lambda's 15-minute ceiling:
`dz-partpicker` runs on a free-tier EC2 instance that `dz-refresher-daily` starts at 04:00 UTC;
the instance runs the sweep from user-data, uploads logs to S3, and powers itself off.

## Hard constraints learned on this AWS account

1. **Lambda reserved concurrency is impossible.** Account concurrency is 5, so
   `ReservedConcurrentExecutions: 1` fails with *decreases account's UnreservedConcurrentExecution
   below its minimum value of [5]*.
2. **CodeBuild cannot run anything.** Every *concurrently running builds* quota is 0, so any
   build fails with *AccountLimitExceededException: Cannot have more than 0 builds in queue*.
   Do not design a CodeBuild path.
3. **Only free-tier EC2 instance types are accepted**: `t3.micro`, `t3.small`, `t4g.micro`,
   `t4g.small`, `c7i-flex.large`, `m7i-flex.large`. Anything larger is rejected by
   *The specified instance type is not eligible for Free Tier*.
4. **Each Secrets Manager secret costs $0.40/month.** Reuse one secret per token across repos.
5. **Never schedule anything on a PC.** Everything runs in the cloud; no Windows startup
   entries, Task Scheduler jobs or registry Run keys.

## A trigger cannot rescue a private repo blocked by billing

If the repo is private and the account's Actions spending limit is reached, the dispatch succeeds
and the job dies in about 4 seconds with:

    The job was not started because recent account payments have failed or your spending limit
    needs to be increased.

Trigger-only does not fix that. Either raise the GitHub spending limit, or move the
**execution** to AWS (EC2), not just the schedule. Public repos are never affected.

## If you do move this repo

1. Copy the reference implementation from `1khvled/koora-clean` -> `AGENTS.md`.
2. Send one manual invocation and read `aws logs tail /aws/lambda/<repo>-trigger` before trusting
   the schedule.
3. Disable the GitHub cron afterwards (`gh workflow disable <file>`), or both will fire and you
   will get double commits.
4. Keep the workflow file: it is the rollback path.
