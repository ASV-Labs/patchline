"""CVSS scoring. Run: python3 -m unittest discover -s agent/tests
The exhaustive checks compare against the independent `cvss` package (RedHat) when it is installed;
they are skipped otherwise, so the agent itself stays standard-library only."""
import itertools
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cvss import base_score, severity  # noqa: E402  (agent/cvss.py, not the PyPI package)
import cvss as ours  # noqa: E402


def _load_reference():
    """The independent PyPI `cvss` package, loaded under another name so it can't shadow agent/cvss.py."""
    import importlib.machinery
    import importlib.util
    here = {str(Path(__file__).resolve().parents[1]), "", "."}
    paths = [p for p in sys.path if p not in here and Path(p or ".").resolve() != Path(__file__).resolve().parents[1]]
    spec = importlib.machinery.PathFinder.find_spec("cvss", paths)
    if not spec or not spec.submodule_search_locations:
        return None
    spec = importlib.util.spec_from_file_location("cvss_reference", spec.origin, submodule_search_locations=spec.submodule_search_locations)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["cvss_reference"] = mod
    spec.loader.exec_module(mod)
    return mod


try:
    ref = _load_reference()
    HAVE_REF = ref is not None and hasattr(ref, "CVSS4")
except Exception:  # noqa: BLE001
    HAVE_REF = False


class Known(unittest.TestCase):
    def test_published_examples(self):
        # values from FIRST's calculators and the GHSA records in Patchline's library
        cases = {
            "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H": 9.8,
            "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H": 10.0,
            "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H": 8.8,
            "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:L/A:L": 5.4,
            "CVSS:3.0/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H": 8.8,
            "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N": 0.0,
            "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N": 9.3,
            "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H": 10.0,
            "CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N": 8.5,
            "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N": 0.0,
        }
        for v, want in cases.items():
            self.assertEqual(ours.base_score(v), want, v)

    def test_bands(self):
        self.assertEqual([severity(x) for x in (None, 0, 0.1, 3.9, 4.0, 6.9, 7.0, 8.9, 9.0, 10)],
                         ["UNKNOWN", "NONE", "LOW", "LOW", "MODERATE", "MODERATE", "HIGH", "HIGH", "CRITICAL", "CRITICAL"])

    def test_malformed(self):
        for v in [None, "", "CVSS:2.0/AV:N", "CVSS:3.1/AV:N", "CVSS:4.0/AV:Z/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N",
                  "AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", "CVSS:3.1/AV:N/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", "x" * 500]:
            self.assertIsNone(ours.base_score(v), repr(v))

    def test_v4_threat_metrics_with_x(self):
        v = "CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N/E:X/CR:X/IR:X/AR:X/MAV:X/MAC:X/MAT:X/MPR:X/MUI:X/MVC:X/MVI:X/MVA:X/MSC:X/MSI:X/MSA:X/S:X/AU:X/R:X/V:X/RE:X/U:X"
        self.assertEqual(ours.base_score(v), ours.base_score(v.split("/E:")[0]))


@unittest.skipUnless(HAVE_REF, "independent cvss package not installed (pip install cvss)")
class AgainstReference(unittest.TestCase):
    def test_every_v4_base_vector(self):
        keys = ["AV", "AC", "AT", "PR", "UI", "VC", "VI", "VA", "SC", "SI", "SA"]
        vals = ["NALP", "LH", "NP", "NLH", "NPA", "HLN", "HLN", "HLN", "HLN", "HLN", "HLN"]
        bad = []
        n = 0
        for combo in itertools.product(*vals):
            v = "CVSS:4.0/" + "/".join(f"{k}:{c}" for k, c in zip(keys, combo))
            n += 1
            want = float(ref.CVSS4(v).base_score)
            got = ours.base_score(v)
            if got != want:
                bad.append((v, got, want))
        self.assertEqual(n, 104976)
        self.assertEqual(bad[:5], [], f"{len(bad)} of {n} differ")

    def test_v3_sample(self):
        rnd = random.Random(7)
        space = [("AV", "NALP"), ("AC", "LH"), ("PR", "NLH"), ("UI", "NR"), ("S", "UC"), ("C", "HLN"), ("I", "HLN"), ("A", "HLN")]
        bad = []
        for combo in itertools.product(*[s for _, s in space]):  # all 2,592 v3 base vectors, both versions
            for ver in ("3.0", "3.1"):
                v = f"CVSS:{ver}/" + "/".join(f"{k}:{c}" for (k, _), c in zip(space, combo))
                want = float(ref.CVSS3(v).base_score)
                got = ours.base_score(v)
                if got != want:
                    bad.append((v, got, want))
        self.assertEqual(bad[:5], [], f"{len(bad)} differ")
        del rnd


if __name__ == "__main__":
    unittest.main()
