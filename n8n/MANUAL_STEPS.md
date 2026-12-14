# n8n setup: manual steps

This repo keeps the n8n side in `n8n/`:

```
n8n/
├── MANUAL_STEPS.md                 # this file
├── scripts/
│   └── sanitize-export.py          # removes email addresses and instance id from exports
├── snippets/
│   ├── guardrail-check.js          # reference copy of the Guardrail Check code node
│   └── count-attempts.js           # reference copy of the Count Attempts code node
└── workflows/
    ├── ai-fix-generator.json       # export of workflow 1 (sanitized)
    └── ci-result.json              # export of workflow 2 (sanitized)
```

## Status

Both workflows are built in the n8n editor. Publish state is set by hand.

| Workflow | n8n ID | Webhook path | State |
|---|---|---|---|
| AI Fix Generator | `GI2Nq1DeHfoHpTA5` | `a5ad5d26-02a6-40ae-9041-a2ccf7fdf7ce` | Draft edited, **unpublished** until you publish it |
| CI Result | `nbbZgyNAQDfwsk9V` | `ci-result-c9e1` | Draft built, **unpublished** |

AI Fix Generator changes made in the editor:
- Extract AI Response names the branch `ci-fix/<run_id>`.
- Guardrail Check (Code) is between Extract AI Response and Create Branch.
- Fix allowed? (IF) sends true to Create Branch. False goes to **Email: AI could not fix this**.
- Not a fix branch? (IF) stops runs whose branch starts with `ci-fix/`.
- The early **Send a message** email is deleted.

CI Result nodes:
- Pass path: **Email: fix passed** sends the PR link and test status.
- Fail path: **Get PR commits** → **Count Attempts** → **Can retry?**. If yes, the retry chain runs: fetch logs and the PR file, build the retry prompt, call the model, parse the reply, run the guardrail, fetch the SHA from the branch, and push to the same branch. If no, **Email: could not fix** is sent.
- Cancelled runs (`result` = `cancelled`) stop without retrying.

Before publishing:
- Set the production webhook URL for CI Result as the GitHub secret `N8N_RESULT_WEBHOOK_URL`. The URL is `https://ayushwadje.app.n8n.cloud/webhook/ci-result-c9e1`. Use the `webhook-test` URL only for test runs.
- Test with the fake-result `curl` in section 4 first.

## Exporting the workflows

The exports contain your Gmail recipient, so run the sanitizer before committing.

1. In n8n, open each workflow, choose the **⋯** menu next to the name, and choose **Download**. Save them as `n8n/workflows/ai-fix-generator.json` and `n8n/workflows/ci-result.json`.
2. From the repo root, run:

   ```bash
   python n8n/scripts/sanitize-export.py n8n/workflows/ai-fix-generator.json n8n/workflows/ci-result.json
   ```

3. Check the result with `git diff -- n8n/workflows`. The recipient should read `<email-redacted>`, and there should be no `instanceId`.

If you run a self-hosted n8n, you can export from the command line instead of step 1:

```bash
n8n export:workflow --id=GI2Nq1DeHfoHpTA5 --output=n8n/workflows/ai-fix-generator.json --pretty
n8n export:workflow --id=nbbZgyNAQDfwsk9V --output=n8n/workflows/ci-result.json --pretty
```

Then run step 2. The n8n Cloud instance used here does not support this CLI export, so use the UI download.

After importing an export into n8n again, set the Gmail recipient yourself. The placeholder is not a valid address.

n8n cannot be changed from the repo, so these steps are done in the n8n UI. The node names below match `workflows/ai-fix-generator.json`.

There are two workflows:

1. **AI Fix Generator** (existing). Failed `main` run → AI fix → guardrail → fix branch `ci-fix/<run_id>` → PR. It no longer sends the "fixed and pushed" email.
2. **CI Result** (new). Receives the PR test result → email on pass, or retry the fix on the same branch (max 3 AI commits), or email "could not fix".

---

## 0. Credentials

| Credential | Type | Used by | Required setting |
|---|---|---|---|
| `Github PAT` (existing) | HTTP Bearer | Fetch Logs, Fetch Change File, Fetch File content, Create Branch, Get File SHA, Push Fixed File, Open Pull Request, and the new GET/PUT nodes | Use a **fine-grained PAT** on this repo: Contents read/write, Pull requests read/write, Actions read. **Do not grant Workflows.** Pushes and PRs made with the default `GITHUB_TOKEN` do not trigger CI, so this token is what makes the PR get tested. |
| `N8N_WEBHOOK_SECRET` (existing) | Header Auth (`x-webhook-secret`) | Webhook 1 and the new CI Result webhook | Same value as the GitHub secret `N8N_WEBHOOK_SECRET` |
| `Gmail account` (existing) | Gmail OAuth2 | Email nodes | Nothing new |
| OpenAI (existing) | OpenAI | Message a model | Nothing new |

Check the PAT's expiry date. An expired PAT makes the first failure after expiry look like a CI bug.

---

## 1. Workflow 1: AI Fix Generator (edit the existing workflow)

You can import `n8n/workflows/ai-fix-generator.json` as a starting point, or edit your live workflow with the same changes. After importing, set the Gmail recipient in the **Send a message** node (it was removed from the file) and reconnect the credentials.

### 1a. Branch name becomes `ci-fix/<run_id>`

The loop guard only skips branches starting with `ci-fix/`. The AI currently chooses `ai-fix/...`, so it has to be overridden.

In **Extract Ai Responce**, replace this line:

```js
const branchName = parsed.branch_name || parsed['branch name'];
```

with:

```js
const branchName = 'ci-fix/' + $('GitHub Failure Webhook').first().json.body.run_id;
```

### 1b. Guardrail check before anything is pushed

1. Add a **Code** node named `Guardrail Check` between **Extract Ai Responce** and **Create Branch**. Paste the contents of `snippets/guardrail-check.js`. Mode: *Run Once for All Items*.
2. Add an **IF** node named `Fix allowed?` after it. Condition: `{{ $json.allowed }}` is `true`.
   - **true** → **Create Branch**
   - **false** → a new **Gmail** node, `AI could not fix this`, described in 1d.

### 1c. Stop on fix branches (belt and braces)

The GitHub notifier already skips `ci-fix/` branches, but add an IF check right after the webhook as a second guard:
`{{ $json.body.branch }}` *starts with* `ci-fix/` → **No Operation**. Only the false path continues to **Fetch Logs**.

### 1d. Remove the early email

1. Delete the **Send a message** node. It sends "fixed and pushed by AI" before the tests have run.
2. Add a **Gmail** node named `Email: AI could not fix this`, fed by the `Fix allowed?` false output. Subject: `CI/CD: AI could not fix this`. Body: the reason from `$json.reason`, the repo, and `https://github.com/{{ $('GitHub Failure Webhook').first().json.body.repo }}/actions/runs/{{ $('GitHub Failure Webhook').first().json.body.run_id }}`.

### 1e. Recommended, not required

- **Fetch Logs returns step summaries only, not the error text.** It calls `/actions/runs/{run_id}/jobs`, which gives step names and conclusions. The AI never sees the actual error. For a better fix, add an HTTP node `GET https://api.github.com/repos/{repo}/actions/jobs/{failed_job_id}/logs` (Github PAT) and pass its text to the prompt.
- **Fetch File content uses `raw_url`.** This works for public repos. For a private repo, switch to `GET /repos/{repo}/contents/{path}?ref={branch}` with the PAT.

---

## 2. Workflow 2: CI Result (new)

Create a new workflow named `CI Result`.

### 2a. Webhook

- **Webhook** node, method `POST`, path: any new random string (not the one from workflow 1).
- Authentication: **Header Auth**, credential `N8N_WEBHOOK_SECRET`.
- Response mode: **Immediately**. GitHub does not need to wait for the whole workflow.

Expected body (see `README.md`):

```json
{
  "result": "success | failure | cancelled",
  "pr_number": 12,
  "branch": "ci-fix/123456789",
  "head_sha": "abc123...",
  "repo": "owner/name",
  "run_id": "123456789",
  "logs_url": "https://github.com/owner/name/actions/runs/123456789"
}
```

Note that the fields are under `$json.body.*`.

### 2b. Routing

1. **IF** `Is cancelled?`: `{{ $json.body.result }}` equals `cancelled` → **No Operation** (a newer push cancelled the run, so it is not an attempt).
2. **IF** `Passed?`: `{{ $json.body.result }}` equals `success`.

**Passed (true path): Gmail `Email: fix passed`**
- Subject: `CI/CD: AI fix passed its tests, ready to review`
- Body: the PR link `https://github.com/{{ $json.body.repo }}/pull/{{ $json.body.pr_number }}`, the branch, the commit, and `{{ $json.body.logs_url }}`. End with: "Nothing was merged automatically. Review the diff and merge if you agree."

**Failed (false path):**

1. **HTTP Request** `Get PR commits`: `GET https://api.github.com/repos/{{ $json.body.repo }}/pulls/{{ $json.body.pr_number }}/commits` (Github PAT).
2. **Code** `Count Attempts`: paste `snippets/count-attempts.js`.
3. **IF** `Can retry?`: `{{ $json.can_retry }}` is `true`.
   - **false** → Gmail `Email: AI could not fix this` with the PR link and `logs_url` (same as 1d).
   - **true** → retry chain below.

**Retry chain (copy from workflow 1, then change these fields):**

| Step | Copy from | Change |
|---|---|---|
| Fetch Logs | Fetch Logs | `run_id` = `{{ $('CI Result Webhook').first().json.body.run_id }}` (name your webhook node accordingly) |
| Fetch file content | Fetch File content | Use the contents API with `?ref={{ branch }}` (see 1e). Do not use the raw URL of the original commit. |
| Build retry prompt | Code in JavaScript | Copy the prompt code. Add: `This is attempt {attempts + 1} of 3. The previous fix did not pass the tests. Here is the new failure log.` Feed it the new logs and the current file content. |
| Message a model | Message a model | Same system prompt. |
| Extract retry response | Extract Ai Responce | **Do not rename the branch.** Use `branch_name = $json.body.branch` from the webhook. Keep `file_path`, `fixed_code` and `base64_content`. |
| Guardrail Check | `snippets/guardrail-check.js` | Same. A rejection goes to the "could not fix" email. |
| Fix allowed? | IF | Same. |
| Get File SHA | Get File SHA | **Add `?ref={{ branch }}`.** Without it, GitHub returns the SHA from `main`, and the push to the fix branch fails. |
| Push Fixed File | Push Fixed File | Branch = the webhook's `branch`. Same PUT body. |

**Do not** copy **Create Branch** or **Open Pull Request**. The branch and PR already exist. The push to the same branch re-runs CI on the PR, which sends the next result back to this workflow.

---

## 3. GitHub repository secret

In **Settings → Secrets and variables → Actions**, add:

| Secret | Value |
|---|---|
| `N8N_RESULT_WEBHOOK_URL` | The **production** URL of the CI Result webhook |

`N8N_WEBHOOK_SECRET` is reused and must match the value in n8n.

Activate both workflows after the test steps below.

---

## 4. Testing

1. **Unit-check the snippets** (no n8n needed): `node` can run `snippets/*.js` with stubbed `$input`. The repo was checked this way for `test.js`, `src/a.test.js`, `.github/workflows/main.yml` (blocked) and `index.js`, `README.md` (allowed).
2. **Fake CI result.** Use the test URL of the CI Result webhook:

   ```bash
   curl -X POST "<CI_RESULT_TEST_URL>" \
     -H "Content-Type: application/json" \
     -H "x-webhook-secret: <SECRET>" \
     -d '{"result":"success","pr_number":1,"branch":"ci-fix/1","head_sha":"abc","repo":"owner/name","run_id":"1","logs_url":"https://example.com"}'
   ```

   Repeat with `"result":"failure"` on a test PR, once for each of attempts 1, 2 and 3. The fourth failure should send "could not fix".
3. **End to end.** On `main`, break `index.js` or `package.json`'s build script, push, and watch: Actions → n8n → PR `ci-fix/...` → CI runs on the PR → one email after it passes.
4. **Guardrail.** Make the AI target a test file (or temporarily change the prompt). Expect "could not fix" and no push.

Never paste the real `x-webhook-secret` into a shared place.
