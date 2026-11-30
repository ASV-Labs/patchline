"""Collector merge and refresh, run end to end against fake OSV and CISA feeds.
Run: python3 -m unittest discover -s agent/tests"""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect  # noqa: E402
from common import fix_prompt, urgency_floor  # noqa: E402

WL = {"layers": {"auth": {"PyPI": ["python-jose"]}, "ai-sdk": {"PyPI": ["litellm"]}, "framework": {"npm": ["next"]}}}
RECENT = "2026-11-20T00:00:00Z"


def rec(vid, pkg, events, aliases=(), published=RECENT, modified=None, sev=None, vector=None, withdrawn=None, summary="s"):
    v = {"id": vid, "aliases": list(aliases), "published": published, "modified": modified or published, "summary": summary,
         "affected": [{"package": {"ecosystem": pkg[0], "name": pkg[1]}, "ranges": [{"type": "ECOSYSTEM", "events": events}]}]}
    if sev:
        v["database_specific"] = {"severity": sev}
    if vector:
        v["severity"] = [{"type": "CVSS_V3" if vector.startswith("CVSS:3") else "CVSS_V4", "score": vector}]
    if withdrawn:
        v["withdrawn"] = withdrawn
    return v


class Feed:
    def __init__(self, records, kev=()):
        self.r = {v["id"]: v for v in records}
        self.kev = {c: {"cveID": c, "dateAdded": "2026-11-28"} for c in kev}
        self.kev_down = False

    def ids(self, watch):
        return {i: v["modified"] for i, v in self.r.items()}

    def vuln(self, vid):
        return self.r.get(vid)

    def kevs(self):
        if self.kev_down:
            raise RuntimeError("cisa down")
        return self.kev


class Merge(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "wl.json").write_text(json.dumps(WL))

    def tearDown(self):
        self.tmp.cleanup()

    def run_feed(self, feed, rebuild=False):
        with redirect_stdout(io.StringIO()):
            rc = collect.run(self.data, None, self.data / "wl.json", 90, rebuild, fetch_ids=feed.ids, fetch_vuln=feed.vuln, fetch_kev=feed.kevs)
        self.assertEqual(rc, 0)
        return json.loads((self.data / "state" / "last_collect.json").read_text())

    def adv(self, aid):
        return json.loads((self.data / "advisories" / f"{aid}.json").read_text())

    def test_python_jose_two_advisories_are_not_mixed(self):
        # The 2026 GHSA lists the 2024 CVE and PYSEC ids as aliases. The 2024 PYSEC record has a fix; the 2026 bug has none.
        g26 = rec("GHSA-3qf3-8w2g-rqmx", ("PyPI", "python-jose"), [{"introduced": "0"}, {"last_affected": "3.5.0"}],
                  aliases=["CVE-2024-33663", "CVE-2026-85394", "GHSA-6c5p-j8vq-pqhj", "PYSEC-2024-232", "PYSEC-2026-4298"],
                  published="2026-09-03T21:31:15Z", modified="2026-11-20T00:00:00Z", sev="CRITICAL")
        p24 = rec("PYSEC-2024-232", ("PyPI", "python-jose"), [{"introduced": "0"}, {"fixed": "3.4.0"}],
                  aliases=["CVE-2024-33663", "GHSA-6c5p-j8vq-pqhj", "GHSA-3qf3-8w2g-rqmx"], published="2024-04-26T00:15:09Z", modified="2026-11-20T00:00:00Z")
        # As in OSV today: one alias group links all four records. The 2026 PYSEC twin names both GHSA ids and
        # both name it back; it joins the 2026 GHSA, whose summary it repeats word for word.
        grp = ["CVE-2024-33663", "CVE-2026-85394", "GHSA-3qf3-8w2g-rqmx", "GHSA-6c5p-j8vq-pqhj", "PYSEC-2024-232", "PYSEC-2026-4298"]
        g26["aliases"] = [a for a in grp if a != g26["id"]]
        g26["summary"] = "python-jose algorithm confusion guard bypassed by DER-encoded public keys"
        p26 = rec("PYSEC-2026-4298", ("PyPI", "python-jose"), [{"introduced": "0"}, {"last_affected": "3.5.0"}],
                  aliases=[a for a in grp if a != "PYSEC-2026-4298"], published="2026-10-15T10:22:43Z",
                  summary="python-jose algorithm confusion guard bypassed by DER-encoded public keys")
        g24 = rec("GHSA-6c5p-j8vq-pqhj", ("PyPI", "python-jose"), [{"introduced": "0"}, {"fixed": "3.4.0"}],
                  aliases=[a for a in grp if a != "GHSA-6c5p-j8vq-pqhj"], published="2024-04-26T00:30:35Z", modified="2026-11-20T00:00:00Z",
                  sev="CRITICAL", summary="python-jose algorithm confusion with OpenSSH ECDSA keys")
        p24["aliases"] = [a for a in grp if a != "PYSEC-2024-232"]
        self.run_feed(Feed([g26, p24, p26, g24]))
        f = self.adv("GHSA-3qf3-8w2g-rqmx")
        self.assertFalse(f["has_fix"])
        self.assertEqual(f["affected"][0]["fixed"], [])
        self.assertEqual(f["published"], "2026-09-03T21:31:15Z")
        self.assertEqual(set(f["parts"]), {"GHSA-3qf3-8w2g-rqmx", "PYSEC-2026-4298"})
        self.assertEqual(urgency_floor(f), "watch")  # no "Patch now" beside a "no fix" prompt
        self.assertIn("There is no fixed release", fix_prompt(f))
        self.assertFalse((self.data / "advisories" / "PYSEC-2024-232.json").exists())  # 2024: outside the window
        self.assertFalse((self.data / "advisories" / "PYSEC-2026-4298.json").exists())
        self.assertFalse((self.data / "advisories" / "GHSA-6c5p-j8vq-pqhj.json").exists())

    def test_ghsa_ranges_win_and_upstream_fix_corrections_land(self):
        g = rec("GHSA-aaaa-bbbb-cccc", ("npm", "next"), [{"introduced": "15.0.0"}, {"fixed": "15.3.2"}], sev="HIGH")
        feed = Feed([g])
        self.run_feed(feed)
        self.assertEqual(self.adv("GHSA-aaaa-bbbb-cccc")["affected"][0]["fixed"], ["15.3.2"])
        g2 = dict(g, modified="2026-11-22T00:00:00Z", affected=[{"package": {"ecosystem": "npm", "name": "next"},
                                                                 "ranges": [{"type": "ECOSYSTEM", "events": [{"introduced": "15.0.0"}, {"fixed": "15.3.3"}]}]}])
        feed.r[g["id"]] = g2
        self.run_feed(feed)
        f = self.adv("GHSA-aaaa-bbbb-cccc")
        self.assertEqual(f["affected"][0]["fixed"], ["15.3.3"])  # the old range does not win
        self.assertEqual(f["versions"], ["15.0.0", "15.3.3"])

    def test_pysec_only_severity_from_vector_and_ghsa_twin_fetched(self):
        p = rec("PYSEC-2026-3861", ("PyPI", "litellm"), [{"introduced": "0"}, {"fixed": "1.80.0"}], aliases=["GHSA-6wvf-77m9-58rm"],
                vector="CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")
        self.run_feed(Feed([p]))
        f = self.adv("GHSA-6wvf-77m9-58rm")
        self.assertEqual(f["severity"], "CRITICAL")
        self.assertIn("base score 9.8", f["severity_source"])
        self.assertEqual(urgency_floor(f), "patch-now")
        # now OSV also has the GHSA record (with its own label): it is fetched and leads
        g = rec("GHSA-6wvf-77m9-58rm", ("PyPI", "litellm"), [{"introduced": "0"}, {"fixed": "1.80.0"}], aliases=["PYSEC-2026-3861"], sev="CRITICAL",
                modified="2026-11-23T00:00:00Z")
        feed = Feed([p])
        feed.r[g["id"]] = g
        feed.ids = lambda w: {"PYSEC-2026-3861": p["modified"]}  # the package query only lists the PYSEC id
        self.run_feed(feed)
        self.assertEqual(self.adv("GHSA-6wvf-77m9-58rm")["osv_id"], "PYSEC-2026-3861")  # OSV said 404 an hour ago: not asked again yet
        sp = self.data / "state" / "seen.json"
        seen = json.loads(sp.read_text())
        seen["missing:GHSA-6wvf-77m9-58rm"] = "2026-01-01T00:00:00+00:00"  # a day later
        sp.write_text(json.dumps(seen))
        self.run_feed(feed)
        f = self.adv("GHSA-6wvf-77m9-58rm")
        self.assertEqual(f["osv_id"], "GHSA-6wvf-77m9-58rm")
        self.assertTrue(f["severity_source"].startswith("feed"))

    def test_v4_vector_scored(self):
        p = rec("PYSEC-2026-4004", ("PyPI", "litellm"), [{"introduced": "0"}, {"fixed": "2.0.0"}],
                vector="CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N/E:X/CR:X/IR:X/AR:X")
        self.run_feed(Feed([p]))
        self.assertEqual(self.adv("PYSEC-2026-4004")["severity"], "HIGH")

    def test_withdrawn_is_marked_not_deleted_and_not_on_error_runs(self):
        g = rec("GHSA-wwww-xxxx-yyyy", ("npm", "next"), [{"introduced": "0"}, {"fixed": "15.0.1"}], sev="LOW")
        feed = Feed([g])
        self.run_feed(feed)
        feed.r[g["id"]] = dict(g, withdrawn="2026-11-25T00:00:00Z", modified="2026-11-25T00:00:00Z")
        self.run_feed(feed)
        f = self.adv("GHSA-wwww-xxxx-yyyy")
        self.assertTrue(f["withdrawn"])

    def test_no_withdrawal_when_fetches_fail(self):
        g = rec("GHSA-eeee-ffff-gggg", ("npm", "next"), [{"introduced": "0"}, {"fixed": "15.0.1"}], sev="LOW")
        feed = Feed([g])
        self.run_feed(feed)
        feed.r[g["id"]] = dict(g, modified="2026-11-26T00:00:00Z")

        def boom(vid):
            raise RuntimeError("network")
        feed.vuln = boom
        st = self.run_feed(feed)
        self.assertTrue(st["errors"])
        self.assertNotIn("withdrawn", self.adv("GHSA-eeee-ffff-gggg"))

    def test_kev_rechecked_every_run_and_kept_when_feed_down(self):
        g = rec("GHSA-kkkk-llll-mmmm", ("npm", "next"), [{"introduced": "0"}, {"fixed": "15.0.1"}], aliases=["CVE-2026-1111"], sev="MODERATE")
        feed = Feed([g])
        self.run_feed(feed)
        self.assertFalse(self.adv("GHSA-kkkk-llll-mmmm")["kev"])
        feed.kev = {"CVE-2026-1111": {"cveID": "CVE-2026-1111", "dateAdded": "2026-11-28"}}  # added to KEV later, record unchanged
        st = self.run_feed(feed)
        self.assertTrue(self.adv("GHSA-kkkk-llll-mmmm")["kev"])
        self.assertIn("GHSA-kkkk-llll-mmmm", st["kev_changed"])
        feed.kev_down = True
        self.run_feed(feed)
        self.assertTrue(self.adv("GHSA-kkkk-llll-mmmm")["kev"])

    def test_copy_kept_unless_facts_change(self):
        g = rec("GHSA-cccc-dddd-eeee", ("npm", "next"), [{"introduced": "0"}, {"fixed": "15.0.1"}], sev="HIGH")
        feed = Feed([g])
        self.run_feed(feed)
        p = self.data / "advisories" / "GHSA-cccc-dddd-eeee.json"
        f = json.loads(p.read_text())
        f["copy"] = {"headline": "next: x", "source": "agent"}
        p.write_text(json.dumps(f))
        feed.r[g["id"]] = dict(g, modified="2026-11-24T00:00:00Z", summary="reworded upstream")
        self.run_feed(feed)
        self.assertEqual(self.adv(g["id"])["copy"]["source"], "agent")  # wording change only: copy stays
        feed.r[g["id"]] = dict(g, modified="2026-11-25T00:00:00Z", database_specific={"severity": "CRITICAL"})
        st = self.run_feed(feed)
        self.assertIsNone(self.adv(g["id"])["copy"])  # severity changed: copy is redone
        self.assertIn(g["id"], st["facts_changed"])

    def test_record_that_moves_advisory_leaves_a_pointer(self):
        p = rec("PYSEC-2026-9000", ("PyPI", "litellm"), [{"introduced": "0"}, {"fixed": "1.0.1"}], aliases=["GHSA-mmmm-nnnn-oooo"], sev="LOW")
        feed = Feed([p])
        self.run_feed(feed)
        self.assertTrue((self.data / "advisories" / "GHSA-mmmm-nnnn-oooo.json").exists())
        feed.r[p["id"]] = dict(p, modified="2026-11-26T00:00:00Z", aliases=["GHSA-mmmm-nnnn-oooo", "GHSA-pppp-qqqq-rrrr"])
        st = self.run_feed(feed)
        self.assertEqual(self.adv("GHSA-mmmm-nnnn-oooo")["moved_to"], "PYSEC-2026-9000")
        self.assertIn("GHSA-mmmm-nnnn-oooo", st["moved"])
        self.assertTrue((self.data / "advisories" / "PYSEC-2026-9000.json").exists())

    def test_late_advisory_still_stored(self):
        # published 20 days ago, first seen now (e.g. after a collector outage): stored, not lost
        g = rec("GHSA-late-late-late", ("npm", "next"), [{"introduced": "0"}, {"fixed": "15.0.1"}], sev="HIGH",
                published="2026-11-09T00:00:00Z")
        st = self.run_feed(Feed([g]))
        self.assertIn("GHSA-late-late-late", st["new"])

    def test_legacy_files_are_rebuilt(self):
        (self.data / "advisories").mkdir(parents=True)
        legacy = {"id": "GHSA-aaaa-bbbb-cccc", "osv_id": "GHSA-aaaa-bbbb-cccc", "aliases": [], "severity": "HIGH", "has_fix": True,
                  "affected": [{"ecosystem": "npm", "package": "next", "fixed": ["15.3.1"]}], "first_seen": "2026-11-28T00:00:00Z",
                  "copy": {"headline": "next: old", "source": "agent"}}
        (self.data / "advisories" / "GHSA-aaaa-bbbb-cccc.json").write_text(json.dumps(legacy))
        g = rec("GHSA-aaaa-bbbb-cccc", ("npm", "next"), [{"introduced": "15.0.0"}, {"fixed": "15.3.2"}], sev="HIGH")
        st = self.run_feed(Feed([g]))
        self.assertTrue(st["rebuild"])
        f = self.adv("GHSA-aaaa-bbbb-cccc")
        self.assertIn("parts", f)
        self.assertEqual(f["first_seen"], "2026-11-28T00:00:00Z")
        self.assertIsNone(f["copy"])  # fixed version changed under the copy


if __name__ == "__main__":
    unittest.main()
