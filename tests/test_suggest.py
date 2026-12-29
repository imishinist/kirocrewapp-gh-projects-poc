import json
import threading
import unittest
from http.server import HTTPServer
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

from backend import server, suggest
from backend.github import GitHubError


def fake(responses):
    calls = []

    def run(args, timeout=90):
        calls.append((args, timeout))
        return responses.pop(0)
    return run, calls


class SuggestTests(unittest.TestCase):
    def setUp(self):
        suggest.clear_cache()

    def test_repo_search_uses_argument_list_variables_and_a_short_timeout(self):
        run, calls = fake([{'data': {'search': {'nodes': [{'nameWithOwner': 'o/api', 'description': None, 'isPrivate': True, 'isArchived': False}]}}}])
        with patch('backend.github.gh', run):
            items = suggest.repos('o/ap')
        self.assertEqual(items, [dict(repo='o/api', description='', private=True, archived=False)])
        args, timeout = calls[0]
        self.assertEqual(args[:3], ['api', 'graphql', '-f'])
        self.assertIn('q=ap in:name user:o', args)
        self.assertLessEqual(timeout, 25)

    def test_results_are_cached_per_query(self):
        run, calls = fake([{'data': {'viewer': {'repositories': {'nodes': []}}}}])
        with patch('backend.github.gh', run):
            suggest.repos('')
            suggest.repos('')
        self.assertEqual(len(calls), 1)

    def test_failures_are_not_cached_and_unsafe_values_never_reach_gh(self):
        run, calls = fake([])
        with patch('backend.github.gh', run):
            for bad in ('-x/y', 'a b', 'a/b/c', 'x' * 101, 'a:b'):
                with self.assertRaises(ValueError):
                    suggest.repos(bad)
            for bad in ('-x', 'a/b', '', 'x' * 40):
                with self.assertRaises(ValueError):
                    suggest.projects(bad, '')
            with self.assertRaises(ValueError):
                suggest.owners('-x')
        self.assertEqual(calls, [])

    def test_projects_for_a_missing_owner_reports_a_japanese_reason(self):
        run, _ = fake([{'data': {'repositoryOwner': None}}])
        with patch('backend.github.gh', run), self.assertRaises(GitHubError) as ctx:
            suggest.projects('nobody', '')
        self.assertEqual(ctx.exception.code, 'owner_not_found')

    def test_projects_keep_the_saved_source_shape(self):
        run, _ = fake([{'data': {'repositoryOwner': {'__typename': 'Organization', 'projectsV2': {'nodes': [{'number': 3, 'title': 'T', 'closed': False}]}}}}])
        with patch('backend.github.gh', run):
            self.assertEqual(suggest.projects('org', 'T'), [dict(owner='org', kind='organization', number=3, title='T', closed=False)])


class SuggestEndpointTests(unittest.TestCase):
    def test_fixture_server_returns_fixture_candidates(self):
        with patch.object(server, 'FIXTURE', True):
            http = HTTPServer(('127.0.0.1', 0), server.Handler)
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                url = f'http://127.0.0.1:{http.server_port}/api/suggest/'
                self.assertEqual([i['repo'] for i in json.load(urlopen(url + 'repos?q=web'))['items']], ['demo/web'])
                self.assertEqual(len(json.load(urlopen(url + 'projects?owner=demo-org&q=')) ['items']), 3)
                with self.assertRaises(HTTPError) as ctx:
                    urlopen(url + 'projects?owner=-x&q=')
                self.assertEqual(ctx.exception.code, 400)
            finally:
                http.shutdown()
                http.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
