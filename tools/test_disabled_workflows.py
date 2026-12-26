"""disabled-workflows.py against a stubbed API (core#143). No network."""

import contextlib
import http.client
import importlib.util
import io
import os
import unittest
import urllib.error
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("disabled_workflows", os.path.join(HERE, "disabled-workflows.py"))
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)


def wf(name, state="active"):
    return {"path": f".github/workflows/{name}", "state": state}


def api(workflows, repos=None):
    """A fetch() over {repo: [workflow, ...] or an exception}."""
    def fetch(path):
        base, _, query = path.partition("?")
        page = int(query.rsplit("page=", 1)[1])
        window = slice((page - 1) * dw.PER_PAGE, page * dw.PER_PAGE)
        if base.startswith("/users/"):
            return (repos or [])[window]
        got = workflows[base.split("/")[3]]
        if isinstance(got, Exception):
            raise got
        return {"workflows": got[window]}
    return fetch


class DisabledWorkflows(unittest.TestCase):
    def test_all_active_is_clean(self):
        self.assertEqual(dw.check(api({"core": [wf("ci.yml")]}), ["core"]), ([], [], 1))

    def test_inactivity_is_a_finding_that_names_the_fix(self):
        findings, _, _ = dw.check(api({"core": [wf("ci.yml"), wf("published-drift.yml", "disabled_inactivity")]}), ["core"])
        self.assertEqual(len(findings), 1)
        self.assertIn("repos/cronologia/core/actions/workflows/published-drift.yml/enable", findings[0])

    def test_disabled_by_hand_is_a_note(self):
        findings, notes, _ = dw.check(api({"tl": [wf("old.yml", "disabled_manually")]}), ["tl"])
        self.assertEqual((findings, len(notes)), ([], 1))

    def test_an_unreachable_repository_is_a_finding_and_the_rest_are_checked(self):
        for error in (urllib.error.URLError("down"), http.client.IncompleteRead(b"[")):
            with self.subTest(error=type(error).__name__):
                fetch = api({"a": error, "b": [wf("x.yml", "disabled_inactivity")]})
                findings, _, _ = dw.check(fetch, ["a", "b"])
                self.assertEqual([f.split()[0] for f in findings], ["UNREACHABLE", "SWITCHED"])

    def test_listings_are_read_to_the_last_page(self):
        many = [wf(f"w{i}.yml") for i in range(dw.PER_PAGE)] + [wf("last.yml", "disabled_inactivity")]
        self.assertEqual(len(dw.check(api({"core": many}), ["core"])[0]), 1)

    def test_private_and_archived_repositories_are_left_out(self):
        repos = [{"name": "core"}, {"name": "archive", "private": True}, {"name": "old", "archived": True}]
        self.assertEqual(dw.repositories(api({}, repos)), ["core"])

    def test_no_repositories_is_not_a_pass(self):
        with mock.patch.object(dw, "get", lambda path, token: []), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(dw.main([]), 1)

    def test_a_refused_token_falls_back_to_the_public_answer(self):
        seen = []

        def urlopen(req, timeout):
            seen.append(req.get_header("Authorization"))
            if seen[-1]:
                raise urllib.error.HTTPError(req.full_url, 403, "no", {}, None)
            return contextlib.closing(io.BytesIO(b'{"ok": 1}'))
        with mock.patch.object(dw.urllib.request, "urlopen", urlopen):
            self.assertEqual(dw.get("/x", "secret"), {"ok": 1})
        self.assertEqual(seen, ["Bearer secret", None])


if __name__ == "__main__":
    unittest.main()
