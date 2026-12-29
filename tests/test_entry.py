"""The host resolves entry relative to the app ui directory."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]

class EntryTests(unittest.TestCase):
    def test_host_entry_resolution(self):
        entry = json.loads((ROOT / 'app.json').read_text())['ui']['entry']
        self.assertEqual(entry, 'dist/index.mjs')
        self.assertEqual(ROOT / 'ui' / entry, ROOT / 'ui/dist/index.mjs')
