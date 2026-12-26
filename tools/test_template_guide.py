"""Every optional key the template supports is documented and exemplified (core#160).

ADR-0001 calls template/data/chronology.example.json the living specification of
every key's shape. By December 2026 it lacked seven of them and the guide lacked
three; one shipped feature was used by no site at all. The keys are read out of
the validator and the page renderer, so a new one fails here until both the
guide and the example carry it.
"""

import json
import os
import re
import unittest

CORE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE = os.path.join(CORE, "template")


def read(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as fh:
        return fh.read()


# A key the example need not show, with the reason.
NOT_IN_EXAMPLE = {"episcopalLineage": "alias of lineage; the validator refuses both together"}


def optional_keys():
    """{'': top-level keys, 'meta': ..., 'events[]': ...} from the code."""
    validator = read(TEMPLATE, "scripts", "validate-data.js")
    build = read(TEMPLATE, "build.js")
    page = build[build.index("function renderPage("):build.index("function main(")]
    test = r"\b%s\.(\w+) (?:!==|===) undefined"
    return {
        "": set(re.findall(test % "d", validator)) | set(re.findall(r"\bdata\.(\w+)", page)),
        "meta": set(re.findall(test % r"d\.meta", validator)),
        "events[]": set(re.findall(test % "ev", validator)),
        "references[]": set(re.findall(test % "r", validator)),
    }


class TemplateGuide(unittest.TestCase):
    def setUp(self):
        self.keys = optional_keys()

    def test_the_sweep_finds_the_known_keys(self):
        # A renamed variable in the validator must fail here, not empty the sweep.
        self.assertLessEqual({"approvalLadder", "chronologySpine", "placesMap", "catalogue", "map", "lineage"}, self.keys[""])
        self.assertLessEqual({"layout", "threads", "vizChips"}, self.keys["meta"])
        self.assertLessEqual({"highlight", "dateClaims", "threads", "figures"}, self.keys["events[]"])
        self.assertLessEqual({"author", "issued", "lang", "evidence"}, self.keys["references[]"])

    def test_the_guide_names_every_key(self):
        guide = read(TEMPLATE, "AGENTS.md")
        # `date`, `organizations` and `disambiguation` are the basic record, not features.
        basic = {"date", "organizations", "disambiguation"}
        missing = [f"{at}.{k}".strip(".") for at, ks in self.keys.items() for k in sorted(ks - basic)
                   if not re.search(r"`(?:[\w\[\]]+\.)?%s\b" % k, guide)]
        self.assertEqual(missing, [], "add these keys to template/AGENTS.md")

    def test_the_example_shows_every_key(self):
        d = json.loads(read(TEMPLATE, "data", "chronology.example.json"))
        have = {"": set(d), "meta": set(d["meta"]), "events[]": {k for e in d["events"] for k in e},
                "references[]": {k for r in d["references"] for k in r}}
        missing = [f"{at}.{k}".strip(".") for at, ks in self.keys.items()
                   for k in sorted(ks - have[at] - set(NOT_IN_EXAMPLE))]
        self.assertEqual(missing, [], "add an example to template/data/chronology.example.json")

    def test_the_example_shows_ids_and_as_of(self):
        # Checked generically in the validator, so the sweep cannot see them.
        d = json.loads(read(TEMPLATE, "data", "chronology.example.json"))
        self.assertTrue(all("id" in x for x in d["events"] + d["figures"]))
        self.assertTrue(any("asOf" in f for f in d["figures"]))
        guide = read(TEMPLATE, "AGENTS.md")
        for key in ("`events[].id`", "`figures[].id`", "`asOf`"):
            self.assertIn(key, guide)

    def test_the_shared_text_is_true_on_every_site(self):
        # core#147: one paragraph, copied to five sites, described other sites' ladders.
        adr = read(CORE, "adr", "0007-approval-is-an-act-about-an-object.md")
        text = adr.split("<!-- shared-text:start -->")[1].split("<!-- shared-text:end -->")[0]
        for lang in ("**en**", "**es**", "**pt**"):
            self.assertIn(lang, text)
        self.assertNotRegex(text, r"(?i)ladder|escalera|escada|lourdes|salette|f[aá]tima|cimbres|guadalupe|medjugorje|this page|esta p[aá]gina")
        self.assertLess(len(text.split()), 3 * 100)

    def test_the_template_gazetteer_is_cores(self):
        self.assertEqual(read(TEMPLATE, "data", "places.json"), read(CORE, "data", "places.json"),
                         "run: node template/scripts/sync-places.js data/places.json")


if __name__ == "__main__":
    unittest.main()
