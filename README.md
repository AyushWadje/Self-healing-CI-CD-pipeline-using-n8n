# Self-Healing CI/CD Pipeline using n8n

> When your CI build fails, this pipeline reads the logs, asks an AI model for a fix, opens a pull request with that fix, and emails you the link. You only review and merge.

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
5. [The n8n workflow, node by node](#the-n8n-workflow-node-by-node)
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

This project closes that loop automatically. A failed GitHub Actions run notifies an [n8n](https://n8n.io) workflow. The workflow collects the evidence (logs, changed file, file content), sends it to an OpenAI model, and receives a proposed fix. It then creates a branch, commits the fixed file, opens a pull request, and emails you a link.

A human stays in control: **the fix arrives as a pull request, never as a direct push to `main`.** You review it like any other change.

## How it works

1. **Push to `main`.** The `CI Pipeline` workflow installs dependencies, runs the tests, and builds the project.
2. **A step fails.** The `notify-n8n-on-failure` job runs only when the previous job failed (`if: failure()`).
3. **Webhook call.** That job sends an authenticated `POST` request to your n8n webhook with the run metadata: `run_id`, `repo`, `branch`, `commit`, `actor`.
4. **Gather context.** n8n fetches the run logs, finds the file changed by the commit, and reads that file's content.
5. **Ask the AI.** The context is sent to an OpenAI model, which returns a proposed fix and a pull request title.
6. **Parse the answer.** A code step extracts the fixed file content and the title from the model's response.
7. **Open a PR.** n8n creates a new branch, looks up the file's SHA, pushes the fixed file, and opens a pull request.
8. **Notify.** n8n sends you an email with the repository, the fix title, and a link to the pull request.

## Architecture

```mermaid
flowchart LR
    A[Push to main] --> B[GitHub Actions: Build-And-Test]
    B -- success --> OK[Done]
    B -- failure --> C[notify-n8n-on-failure]
    C -- "POST + secret header" --> D[n8n Webhook]
    D --> E[Fetch logs and changed file]
    E --> F[OpenAI model proposes fix]
    F --> G[Create branch and push fix]
    G --> H[Open pull request]
    H --> I[Email notification]
    I --> J[You review and merge]
```

## The n8n workflow, node by node

![n8n workflow](docs/n8n-workflow.png)

The workflow has 12 nodes. Names below match the nodes on the canvas.

| # | Node | Type | What it does |
|---|------|------|--------------|
| 1 | **GitHub Failure Webhook** | Webhook (POST) | Receives the failure notification from GitHub Actions. |
| 2 | **Fetch Logs** | HTTP Request | Gets the logs of the failed run from the GitHub API. |
| 3 | **Fetch Change File** | HTTP Request | Finds which file the failing commit changed. |
| 4 | **Fetch File content** | HTTP Request | Reads the current content of that file. |
| 5 | **Code in JavaScript** | Code | Combines logs, file name and file content into one prompt for the model. |
| 6 | **Message a model** | OpenAI | Sends the prompt and returns the proposed fix. |
| 7 | **Extract AI Response** | Code | Pulls the fixed content and the PR title out of the model reply. |
| 8 | **Create Branch** | HTTP Request | Creates a new fix branch from the failing branch. |
| 9 | **Get File SHA** | HTTP Request | Gets the file's current SHA, which GitHub requires to update a file. |
| 10 | **Push Fixed File** | HTTP Request | Commits the fixed file to the new branch. |
| 11 | **Open Pull Request** | HTTP Request | Opens a pull request from the fix branch into the base branch. |
| 12 | **Send a message** | Gmail | Emails you the result and the pull request link. |

### What the notification looks like

> **Subject:** CI/CD Failure: fixed and pushed by AI
>
> The AI Self-Healing Pipeline has automatically detected and fixed a CI/CD failure in your repository.
> Repository: `<owner>/<repo>`
> Fix Title: `fix: update test command to include coverage`
> A Pull Request has been created. Please review and merge.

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
│       └── main.yml        # CI pipeline + failure notifier
├── docs/                   # Demo video and workflow screenshot
├── index.js                # Sample app entry (used by `npm run build`)
├── test.js                 # Smoke test (used by `npm test`)
├── package.json
└── README.md
```

The Node.js app is intentionally tiny. It exists to give the pipeline something to build and test, so the self-healing flow can be demonstrated end to end.

## Getting started

### Prerequisites

- A GitHub repository (fork or clone this one)
- An [n8n](https://n8n.io) instance (cloud or self-hosted) that GitHub can reach over HTTPS
- An OpenAI API key
- A GitHub personal access token with permission to read the repo and write contents and pull requests
- A Gmail account connected to n8n through OAuth

### 1. Set up n8n

1. Create a new workflow and build the 12 nodes listed above, in order, or import your exported workflow JSON.
2. Add credentials in n8n: **OpenAI**, **Gmail (OAuth2)**, and a **GitHub token** for the HTTP Request nodes.
3. In the **GitHub Failure Webhook** node:
   - Method: `POST`
   - Add header authentication so that requests must carry the `x-webhook-secret` header with your secret value.
4. Copy the **production** webhook URL and activate the workflow.

### 2. Add GitHub secrets

In your repository go to **Settings, Secrets and variables, Actions** and add:

| Secret | Value |
|--------|-------|
| `N8N_WEBHOOK_URL` | The production webhook URL from n8n |
| `N8N_WEBHOOK_SECRET` | The shared secret that n8n checks in `x-webhook-secret` |

### 3. Push to `main`

The workflow in `.github/workflows/main.yml` runs on every push to `main`. If any step in `Build-And-Test` fails, the notifier job calls n8n.

## Configuration reference

The notifier job in `.github/workflows/main.yml`:

```yaml
notify-n8n-on-failure:
  runs-on: ubuntu-latest
  needs: Build-And-Test
  if: failure()
  steps:
    - name: Trigger n8n webhook
      run: |
        curl --fail-with-body -X POST "${{ secrets.N8N_WEBHOOK_URL }}" \
          -H "Content-Type: application/json" \
          -H "x-webhook-secret: ${{ secrets.N8N_WEBHOOK_SECRET }}" \
          -d '{ "run_id": "...", "repo": "...", "branch": "...", "commit": "...", "actor": "..." }'
```

Webhook payload:

| Field | Meaning |
|-------|---------|
| `run_id` | ID of the failed workflow run (used to fetch logs) |
| `repo` | `owner/name` of the repository |
| `branch` | Branch that failed |
| `commit` | SHA of the failing commit |
| `actor` | User who pushed the commit |

## Try it yourself: trigger a failure

1. Make sure the secrets above are set and the n8n workflow is active.
2. Break something on a branch that gets pushed to `main`, for example change the test command in the workflow to a command that does not exist, or introduce an error in `test.js`.
3. Push. Watch **Actions** turn red.
4. Within a minute or two, check **Pull requests** for the new fix branch, and your inbox for the notification.
5. Review the diff. Merge it if you agree.

## Safety and design decisions

- **Pull request, not direct push.** The AI never writes to `main`. Every change goes through review.
- **Authenticated webhook.** The `x-webhook-secret` header stops anyone who finds the URL from triggering your workflow.
- **Secrets stay in secrets.** The webhook URL and secret live in GitHub Actions secrets and n8n credentials, never in the repository.
- **Runs only on failure.** The notifier job is guarded by `if: failure()`, so green builds cost nothing.
- **Fail loudly.** `curl --fail-with-body` makes the notifier step fail if n8n rejects the request, so a broken integration is visible.

## Limitations

Please read these before relying on it:

- **AI fixes can be wrong.** Always read the diff. The pipeline is designed to save you the typing, not the thinking.
- **Single-file fixes.** The workflow fetches and rewrites the file changed by the failing commit. Failures caused by several files, dependencies, or infrastructure are out of scope.
- **Log size.** Very large logs may need trimming before they fit in the model's context.
- **Loop risk.** A fix that itself fails CI could trigger another run. Keep the notifier on `main` only, as it is now, and consider the roadmap item below.
- **Cost.** Each failure makes one model call. Cheap, but not free.

## Roadmap

Ideas to make it more robust and more useful:

- [ ] Trim logs to the failing step before sending them to the model
- [ ] Attempt limit per commit to prevent fix loops
- [ ] Support fixes that touch multiple files
- [ ] Run the tests on the fix branch and include the result in the email
- [ ] Post the explanation of the fix as a comment on the pull request
- [ ] Slack or Microsoft Teams notifications
- [ ] Label PRs created by the bot (for example `ai-fix`) so they are easy to filter
- [ ] Export the n8n workflow JSON into the repo (`n8n/workflow.json`) so setup is one import

## Author

**Ayush Wadje**
GitHub: [github.com/AyushWadje](https://github.com/AyushWadje)
