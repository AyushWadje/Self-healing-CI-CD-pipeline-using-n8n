// n8n Code node: "Count Attempts"  (mode: Run Once for All Items)
// Used only by the "CI Result" workflow, on a failed fix PR.
// Input: GET https://api.github.com/repos/{repo}/pulls/{pr_number}/commits
//        (the HTTP node returns one item per commit).
// The fix branch is cut from main, so every commit on it is an AI fix attempt.
// Attempts 1..3 are allowed: with 3 commits on the branch, no more retries.

const MAX_ATTEMPTS = 3;

const attempts = $input.all().length;

return [{
  json: {
    attempts,
    max_attempts: MAX_ATTEMPTS,
    can_retry: attempts < MAX_ATTEMPTS,
  },
}];
