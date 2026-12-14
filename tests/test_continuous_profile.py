"""Test the actual overlay policy without importing an EC2 database or service."""

import ast
import os
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


ROUTER = (Path(__file__).resolve().parents[1]
          / "deploy/continuo/backend-overlay/app/routers/control_ws.py")
POLICY = {
    "physical_release_validated", "physical_movement_codes",
    "configured_continuous_codes", "continuous_codes",
}


class ContinuousProfileTest(unittest.TestCase):
    def setUp(self):
        self.settings = {
            "IOT_PHYSICAL_RELEASE_VALIDATED": "1",
            "IOT_PHYSICAL_MOVEMENT_CODES": "1,3,10,12",
            "IOT_WSS_CONTINUOUS_ENABLED": "1",
            "IOT_WSS_CONTINUOUS_CODES": "3,10,11",
        }
        self.enterContext(patch.dict(os.environ, self.settings))
        self.online = False
        self.link = SimpleNamespace(
            registered=True, physical_map_ok=True, continuous_codes=(3,),
            event_capable=True, event_verified=True, anchor_id=1,
        )
        ast_body = ast.parse(ROUTER.read_text(encoding="utf-8")).body
        selected = [
            node for node in ast_body
            if (isinstance(node, ast.FunctionDef) and node.name in POLICY)
            or (isinstance(node, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id in {"BANK_VEHICLE", "CONTINUOUS_CODES"}
                for target in node.targets
            ))
        ]
        self.policy = {
            "os": os,
            "ACCESSORY_CODES": (12, 13, 14, 15),
            "devices": {1: self.link},
            "device_is_online": lambda vehicle: vehicle == 1 and self.online,
        }
        exec(compile(ast.Module(body=selected, type_ignores=[]), str(ROUTER), "exec"), self.policy)

    def test_configured_codes_survive_disconnect(self):
        self.assertEqual(self.policy["configured_continuous_codes"](), (3, 10))
        self.assertEqual(self.policy["continuous_codes"](self.link), ())
        self.online = True
        self.assertEqual(self.policy["continuous_codes"](self.link), (3,))
        self.online = False
        self.assertEqual(self.policy["configured_continuous_codes"](), (3, 10))
        self.assertEqual(self.policy["continuous_codes"](self.link), ())

    def test_requires_current_authenticated_compatible_device(self):
        self.online = True
        available = self.policy["continuous_codes"]
        self.assertEqual(available(SimpleNamespace(**vars(self.link))), ())
        for name in ("registered", "physical_map_ok", "event_verified", "anchor_id"):
            with self.subTest(name=name), patch.object(self.link, name, False):
                self.assertEqual(available(self.link), ())
        self.assertEqual(available(self.link), (3,))

    def test_empty_or_disabled_profiles_do_not_authorize_motion(self):
        self.online = True
        for name in self.settings:
            with self.subTest(name=name), patch.dict(os.environ, {name: ""}):
                self.assertEqual(self.policy["configured_continuous_codes"](), ())
                self.assertEqual(self.policy["continuous_codes"](self.link), ())


if __name__ == "__main__":
    unittest.main()
