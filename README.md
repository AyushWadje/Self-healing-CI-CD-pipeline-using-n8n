# Self-Healing CI/CD Pipeline using n8n

> When your CI build fails, this pipeline asks an AI model for a fix and opens a pull request with it. CI then runs the tests on that PR. If they pass, you get an email with the link. If they fail, the AI tries again, up to three attempts in total. You only review and merge.

![GitHub Actions](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions&logoColor=white)
![n8n](https://img.shields.io/badge/Automation-n8n-EA4B71?logo=n8n&logoColor=white)
![OpenAI](https://img.shields.io/badge/AI-OpenAI-412991?logo=openai&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20-339933?logo=nodedotjs&logoColor=white)

[![Watch the demo](docs/demo-poster.jpg)](docs/demo.mp4)

*Click the image to watch the 24-second demo.*

---

## Table of contents

1. [The problem](#the-problem)
2. [The solution](#the-solution)
3. [How it works](#how-it-works)
4. [Architecture](#architecture)
5. [The n8n workflows](#the-n8n-workflows)
6. [Tech stack](#tech-stack)
7. [Repository structure](#repository-structure)
8. [Getting started](#getting-started)
9. [Configuration reference](#configuration-reference)
10. [Try it yourself: trigger a failure](#try-it-yourself-trigger-a-failure)
11. [Safety and design decisions](#safety-and-design-decisions)
12. [Limitations](#limitations)
13. [Roadmap](#roadmap)
14. [Author](#author)

---

## The problem

A red build is rarely hard to fix, but it is slow to fix:

- Someone has to notice the failure.
- They open the run, scroll through logs, and find the failing step.
- They find the file that caused it, make a small change, push a branch, and open a pull request.

For simple failures (a wrong command, a config typo, a missing flag) the fix takes a minute, while the context switching around it takes much longer. Multiplied across a team and a week, that is a lot of interrupted work.

## The solution

This project closes that loop automatically. A failed GitHub Actions run notifies an [n8n](https://n8n.io) workflow. The workflow collects the evidence (logs, changed file, file content), asks an OpenAI model for a fix, and pushes that fix to a new `ci-fix/` branch and opens a pull request.

The pull request is tested like any other change. **You only get an email once its tests pass.** If they fail, the new failure is sent back to the AI, up to three attempts in total. A fix that touches test files or workflows is rejected.

A human stays in control: **the fix arrives as a pull request, never as a direct push to `main`, and nothing is merged automatically.**

## How it works

1. **Push to `main`.** The `CI Pipeline` workflow installs dependencies, runs the tests, and builds the project.
2. **A step fails.** The `notify-n8n-on-failure` job runs only for pushes to `main` (`if: failure()`) and calls n8n with the run metadata.
3. **Ask the AI.** n8n fetches the run logs and the changed file, and asks an OpenAI model for a fix.
4. **Guardrail check.** n8n rejects any fix that touches a test file or anything under `.github/workflows/`. A rejected fix ends with an "AI could not fix this" email.
5. **Open a fix PR.** n8n pushes the fix to a new `ci-fix/<run_id>` branch. It uses a personal access token, because pushes made with the default `GITHUB_TOKEN` would not start CI. It then opens a pull request.
6. **Test the PR.** The `CI Pipeline` runs on the PR. A scope guard (`guard-fix-scope`) also fails it if it touches tests or workflows.
7. **Report the result.** The `report-to-n8n` job calls a second n8n webhook (`CI Result`) with the outcome, the PR number, the branch and the logs link.
8. **Decide.** On pass, n8n emails you the PR link and the test status. On fail, n8n sends the new logs back to the AI and pushes to the same branch. This repeats until there are three AI fix commits. After that n8n emails "AI could not fix this" with the logs.
9. **You review and merge.** Nothing is merged automatically.

## Architecture

```mermaid
flowchart LR
    A[Push to main] --> B[CI: Build-And-Test]
    B -- failure --> C[n8n webhook 1: AI Fix Generator]
    C --> D[AI proposes fix]
    D -- touches tests or workflows --> X[Email: AI could not fix this]
    D -- allowed --> E[Push ci-fix/ branch and open PR]
    E --> F[CI runs on the PR]
    F --> G[n8n webhook 2: CI Result]
    G -- pass --> H[Email: PR ready to review]
    G -- fail, under 3 attempts --> D
    G -- fail, 3 attempts --> X
    H --> I[You review and merge]
```

## The n8n workflows

The n8n side is documented in [n8n/MANUAL_STEPS.md](n8n/MANUAL_STEPS.md). It covers the changes to make in the n8n UI, which cannot be made from this repo.

**AI Fix Generator (webhook 1).** An export is in [n8n/workflows/ai-fix-generator.json](n8n/workflows/ai-fix-generator.json). Its nodes are:

| # | Node | Type | What it does |
|---|------|------|--------------|
| 1 | **GitHub Failure Webhook** | Webhook (POST) | Receives the failure notification from GitHub Actions. |
| 2 | **Not a fix branch?** | IF | Stops the run if the failing branch starts with `ci-fix/`. |
| 3 | **Fetch Logs** | HTTP Request | Gets the jobs and steps of the failed run. |
| 4 | **Fetch Change File** | HTTP Request | Finds which file the failing commit changed. |
| 5 | **Fetch File content** | HTTP Request | Reads the current content of that file. |
| 6 | **Code in JavaScript** | Code | Combines logs, file name and file content into one prompt. |
| 7 | **Message a model** | OpenAI | Sends the prompt and returns the proposed fix. |
| 8 | **Extract Ai Responce** | Code | Pulls the fixed content and PR title out of the reply. Names the branch `ci-fix/<run_id>`. |
| 9 | **Guardrail Check** | Code | Rejects fixes to test files or `.github/workflows/` (see [n8n/snippets/guardrail-check.js](n8n/snippets/guardrail-check.js)). |
| 10 | **Fix allowed?** | IF | Continues if the fix is allowed. If not, sends the rejection email. |
| 11 | **Email: AI could not fix this** | Gmail | Sends the rejection reason and the logs link. |
| 12 | **Create Branch** | HTTP Request | Creates the `ci-fix/` branch from the failing commit. |
| 13 | **Get File SHA** | HTTP Request | Gets the file's current SHA, which GitHub requires to update a file. |
| 14 | **Push Fixed File** | HTTP Request | Commits the fixed file to the branch. |
| 15 | **Open Pull Request** | HTTP Request | Opens a pull request from the fix branch into `main`. |

The early "fixed and pushed" email is removed from this workflow.

**CI Result (webhook 2).** Receives the PR test result. On pass it emails you. On fail it counts the AI commits on the branch (see [n8n/snippets/count-attempts.js](n8n/snippets/count-attempts.js)). It either retries on the same branch or sends "could not fix". Its nodes are listed in [n8n/MANUAL_STEPS.md](n8n/MANUAL_STEPS.md).

### What the notifications look like

> **Subject:** CI/CD: AI fix passed its tests, ready to review
>
> Repository: `<owner>/<repo>`
> Pull request: `https://github.com/<owner>/<repo>/pull/<number>`
> Tests: passed
>
> Nothing was merged automatically. Review the diff and merge if you agree.

If the fix fails three times, the subject is `CI/CD: AI could not fix this`, and the email includes the logs link.

## Tech stack

| Layer | Tool |
|-------|------|
| CI | GitHub Actions |
| Orchestration | n8n |
| AI | OpenAI (the "Message a model" node) |
| Source control API | GitHub REST API |
| Notification | Gmail |
| Sample app | Node.js 20, Express 5 |

## Repository structure

```
.
├── .github/
│   └── workflows/
│       └── main.yml            # CI pipeline, fix-PR scope guard, result reporter, failure notifier
├── docs/                       # Demo video and workflow screenshot
├── n8n/
│   ├── MANUAL_STEPS.md         # n8n setup, status, and export steps
│   ├── scripts/
│   │   └── sanitize-export.py  # Removes email addresses and instance id from exports
│   ├── snippets/
│   │   ├── guardrail-check.js  # Code node: blocks fixes to tests and workflows
│   │   └── count-attempts.js   # Code node: counts AI attempts on a fix PR
│   └── workflows/
│       ├── ai-fix-generator.json  # Export of the AI Fix Generator workflow (sanitized)
│       └── ci-result.json         # Export of the CI Result workflow (sanitized)
├── index.js                    # Sample app entry (used by `npm run build`)
├── test.js                     # Smoke test (used by `npm test`)
├── package.json
└── README.md
```

The Node.js app is intentionally tiny. It exists to give the pipeline something to build and test, so the self-healing flow can be demonstrated end to end.

## Getting started

### Prerequisites

- A GitHub repository (fork or clone this one)
- An [n8n](https://n8n.io) instance (cloud or self-hosted) that GitHub can reach over HTTPS
- An OpenAI API key
- A **fine-grained GitHub personal access token** for this repository with Contents (read and write), Pull requests (read and write) and Actions (read). Do **not** grant Workflows. The token must not be the default `GITHUB_TOKEN`, because PRs created with that token do not trigger CI.
- A Gmail account connected to n8n through OAuth

### 1. Set up n8n

1. Import [n8n/workflows/ai-fix-generator.json](n8n/workflows/ai-fix-generator.json), or build the 15 nodes listed in the table above by hand.
2. Apply the changes in [n8n/MANUAL_STEPS.md](n8n/MANUAL_STEPS.md) section 1. This includes the guardrail check and removing the early email.
3. Add credentials in n8n: **OpenAI**, **Gmail (OAuth2)**, and the **GitHub PAT** (HTTP Bearer) used by the HTTP Request nodes.
4. In the **GitHub Failure Webhook** node, use Header Auth so requests must carry the `x-webhook-secret` header.
5. Build the **CI Result** workflow as described in [n8n/MANUAL_STEPS.md](n8n/MANUAL_STEPS.md) section 2. Its webhook path is `ci-result-c9e1`.
6. Copy the **production** URL of each webhook and activate both workflows.

### 2. Add GitHub secrets

In your repository go to **Settings, Secrets and variables, Actions** and add:

| Secret | Value |
|--------|-------|
| `N8N_WEBHOOK_URL` | The production URL of the **GitHub Failure Webhook** |
| `N8N_WEBHOOK_SECRET` | The shared secret that n8n checks in `x-webhook-secret` |
| `N8N_RESULT_WEBHOOK_URL` | The production URL of the **CI Result** webhook |

### 3. Push to `main`

The workflow in `.github/workflows/main.yml` runs on every push and pull request to `main`. If `Build-And-Test` fails on a push, the notifier job calls the first webhook. Pull requests from `ci-fix/` branches are checked and reported to the second webhook.

## Configuration reference

The failure notifier in `.github/workflows/main.yml` (push to `main` only):

```yaml
notify-n8n-on-failure:
  runs-on: ubuntu-latest
  needs: Build-And-Test
  if: failure() && github.event_name == 'push' && !startsWith(github.ref_name, 'ci-fix/')
```

Webhook 1 payload (`GitHub Failure Webhook`):

| Field | Meaning |
|-------|---------|
| `run_id` | ID of the failed workflow run (used to fetch logs) |
| `repo` | `owner/name` of the repository |
| `branch` | Branch that failed |
| `commit` | SHA of the failing commit |
| `actor` | User who pushed the commit |

The result reporter (`report-to-n8n` job) sends this to the CI Result webhook:

| Field | Meaning |
|-------|---------|
| `result` | `success`, `failure` or `cancelled` (a newer push cancelled the run) |
| `pr_number` | Number of the fix pull request |
| `branch` | The `ci-fix/` branch |
| `head_sha` | The commit that was tested |
| `repo` | `owner/name` of the repository |
| `run_id` | ID of the PR's CI run |
| `logs_url` | Link to the PR's CI run |

## Try it yourself: trigger a failure

1. Make sure the secrets above are set and both n8n workflows are active.
2. Break something on a branch that gets pushed to `main`, for example change the build script in `package.json` to a command that does not exist, or introduce an error in `index.js`.
3. Push. Watch **Actions** turn red.
4. Within a few minutes, check **Pull requests** for the new `ci-fix/` PR. Its CI run appears under **Actions**. Your email arrives only after that run passes.
5. Review the diff. Merge it if you agree.

## Safety and design decisions

- **Pull request, not direct push.** The AI never writes to `main`. Every change goes through review.
- **Tests must pass first.** The "ready to review" email is sent only after the fix PR's tests pass.
- **No test or workflow edits.** n8n rejects them before pushing. The `guard-fix-scope` job fails the PR if one gets through. The token has no Workflows permission, so GitHub refuses pushes that change workflow files.
- **Loop guards.** The failure notifier skips `ci-fix/` branches, and n8n skips them too. Each failure gets at most three AI fix commits.
- **Never merges.** Nothing in the pipeline calls a merge endpoint.
- **Authenticated webhooks.** The `x-webhook-secret` header stops anyone who finds a URL from triggering a workflow.
- **Secrets stay in secrets.** Webhook URLs and secrets live in GitHub Actions secrets and n8n credentials, never in the repository.
- **Exports are sanitized.** `n8n/scripts/sanitize-export.py` removes email addresses and the n8n instance id before a workflow export is committed. Run it on every export (see [n8n/MANUAL_STEPS.md](n8n/MANUAL_STEPS.md), "Exporting the workflows").
- **Fail loudly.** `curl --fail-with-body` makes a notifier step fail if n8n rejects the request, so a broken integration is visible.

## Limitations

Please read these before relying on it:

- **AI fixes can be wrong.** Always read the diff. The pipeline is designed to save you the typing, not the thinking.
- **Single-file fixes.** The workflow fetches and rewrites the file changed by the failing commit. Failures caused by several files, dependencies, or infrastructure are out of scope.
- **Log detail.** The current fetch step sends step names and outcomes, not the error text. Adding the job-log endpoint is recommended (see `n8n/MANUAL_STEPS.md`).
- **Attempt limit is per PR.** Three AI commits in total. A fix that passes on attempt 2 still needs your review.
- **Cost.** Each attempt makes one model call. Cheap, but not free.

## Roadmap

Ideas to make it more robust and more useful:

- [ ] Trim logs to the failing step before sending them to the model
- [x] Attempt limit per commit to prevent fix loops
- [ ] Support fixes that touch multiple files
- [x] Run the tests on the fix branch and include the result in the email
- [ ] Post the explanation of the fix as a comment on the pull request
- [ ] Slack or Microsoft Teams notifications
- [ ] Label PRs created by the bot (for example `ai-fix`) so they are easy to filter
- [x] Export the n8n workflow JSON into the repo (`n8n/workflows/`)

## Author

**Ayush Wadje**
GitHub: [github.com/AyushWadje](https://github.com/AyushWadje)
