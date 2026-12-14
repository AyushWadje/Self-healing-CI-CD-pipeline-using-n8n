#!/usr/bin/env python3
"""Remove personal data from exported n8n workflow JSON before committing it.

Usage:
    python n8n/scripts/sanitize-export.py n8n/workflows/ai-fix-generator.json n8n/workflows/ci-result.json

What it does, per file:
  - replaces every email address in the workflow with a placeholder
    (the Gmail "To" fields hold your address)
  - removes the n8n instance id under meta.instanceId
  - rewrites the file in place with stable formatting (2-space indent, LF)

It does not touch credential ids or workflow ids. Those are references, not secrets.
"""
import json
import re
import sys

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
PLACEHOLDER = "<email-redacted>"  # no "@" here, so re-running the script is a no-op


def scrub(value):
    if isinstance(value, dict):
        return {k: scrub(v) for k, v in value.items() if k != "instanceId"}
    if isinstance(value, list):
        return [scrub(v) for v in value]
    if isinstance(value, str):
        return EMAIL.sub(PLACEHOLDER, value)
    return value


def main(paths):
    if not paths:
        print(__doc__)
        return 1
    for path in paths:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        clean = scrub(data)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump(clean, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print("sanitized:", path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
