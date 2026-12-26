#!/usr/bin/env python3
"""Has GitHub switched a workflow off, in any of our repositories?

Why this exists
---------------
In a public repository GitHub disables scheduled workflows after 60 days
without repository activity. It did so to core's own published-drift.yml in
December 2026 (core#143), and nothing said so: the watchdog issue opens when a
check FAILS (core#99), and a check that has been switched off never runs, so
silence looked like health.

This asks GitHub for the state of every workflow of every public repository of
the organisation and reports each one that is `disabled_inactivity`. A workflow
a person disabled by hand is printed as a note, because that was a decision.

It cannot report its own workflow being disabled. Core's workflows are exposed
together, so the same command also has to run from one site's weekly job, which
stays active because it commits.

Usage
-----
    python3 tools/disabled-workflows.py              # every public repository
    python3 tools/disabled-workflows.py --repos core,rcc
Exit status 1 when a workflow is switched off, or when a repository could not
be checked: not knowing is a finding, not a pass. GITHUB_TOKEN, when set, is
sent to api.github.com only, for its higher rate limit. Stdlib only.
"""

import argparse
import http.client
import json
import os
import sys
import urllib.error
import urllib.request

OWNER = "cronologia"
API = "https://api.github.com"
PER_PAGE = 100


def get(path, token=None, timeout=30):
    """GET one API path as JSON.

    A workflow's token is scoped to its own repository. Where GitHub refuses it
    for another one, the public data is still readable without it.
    """
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "cronologia-disabled-workflows/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with urllib.request.urlopen(urllib.request.Request(API + path, headers=headers), timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if token and e.code in (401, 403, 404):
            return get(path, None, timeout)
        raise


def pages(fetch, path, key=None):
    """Every item of a paged listing."""
    out, n = [], 1
    while True:
        body = fetch(f"{path}{'&' if '?' in path else '?'}per_page={PER_PAGE}&page={n}")
        items = body[key] if key else body
        out.extend(items)
        if len(items) < PER_PAGE:
            return out
        n += 1


def repositories(fetch):
    """Public, unarchived repositories: archiving one stops its workflows on purpose."""
    return sorted(r["name"] for r in pages(fetch, f"/users/{OWNER}/repos")
                  if not r.get("private") and not r.get("archived"))


def check(fetch, repos):
    """(findings, notes, workflows seen); findings and notes are printable lines."""
    findings, notes, seen = [], [], 0
    for repo in repos:
        try:
            workflows = pages(fetch, f"/repos/{OWNER}/{repo}/actions/workflows", "workflows")
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, KeyError, ValueError) as e:
            findings.append(f"UNREACHABLE  {repo}: {e}")
            continue
        for w in workflows:
            seen += 1
            name = w["path"].rsplit("/", 1)[-1]
            if w["state"] == "disabled_inactivity":
                findings.append(f"SWITCHED OFF {repo}: {name} (by GitHub, for inactivity). Turn it on again:\n"
                                f"             gh api -X PUT repos/{OWNER}/{repo}/actions/workflows/{name}/enable")
            elif w["state"] == "disabled_manually":
                notes.append(f"note         {repo}: {name} was disabled by hand")
    return findings, notes, seen


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--repos", default="", help="comma-separated names (default: every public repository)")
    args = ap.parse_args(argv)
    token = os.environ.get("GITHUB_TOKEN") or None

    def fetch(path):
        return get(path, token)

    repos = [r.strip() for r in args.repos.split(",") if r.strip()]
    if not repos:
        try:
            repos = repositories(fetch)
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ValueError) as e:
            print(f"UNREACHABLE  the list of repositories: {e}")
            return 1
    if not repos:
        print("No repositories to check. That is a finding, not a pass.")
        return 1
    findings, notes, seen = check(fetch, repos)
    for line in findings + notes:
        print(line)
    print(f"{seen} workflow(s) in {len(repos)} repositories checked; {len(findings)} finding(s).")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
