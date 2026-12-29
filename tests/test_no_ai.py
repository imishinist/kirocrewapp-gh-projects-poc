"""This app never calls an AI/LLM. Results are deterministic statistics over GitHub data."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = [*ROOT.glob('backend/*.py'), *ROOT.glob('ui/src/*.ts'), *ROOT.glob('ui/src/*.tsx'), ROOT / 'app.json', ROOT / 'ui/package.json']
AI_WORDS = re.compile(r'openai|anthropic|bedrock|gemini|llm|gpt-|chat/completions|langchain|generateText|ollama|huggingface|sagemaker', re.I)
NETWORK_IMPORTS = re.compile(r'^\s*(import|from)\s+(urllib\.request|http\.client|requests|httpx|aiohttp|socket)\b', re.M)


class NoAiTest(unittest.TestCase):
    def test_no_ai_provider_or_sdk_is_referenced(self):
        for path in SOURCES:
            self.assertIsNone(AI_WORDS.search(path.read_text()), path)

    def test_backend_reaches_the_network_only_through_the_gh_cli(self):
        for path in ROOT.glob('backend/*.py'):
            self.assertIsNone(NETWORK_IMPORTS.search(path.read_text()), path)

    def test_readme_states_it(self):
        self.assertIn('AI（LLM）を呼び出しません', (ROOT / 'README.md').read_text())


if __name__ == '__main__':
    unittest.main()
