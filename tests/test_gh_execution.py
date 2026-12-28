"""Execution resolution and credential-free failures; no GitHub or host settings writes."""
import os
import subprocess
import sys
import unittest
from types import ModuleType, SimpleNamespace
from unittest.mock import Mock, patch
from backend.github import gh, gh_executable, GitHubError


class GhExecutionTests(unittest.TestCase):
    def setUp(self):
        self.sdk = SimpleNamespace(vetted_executable=Mock(return_value='/trusted/gh'),
                                   provider_executable_candidates=Mock(return_value=['/candidate/gh']))
        root, apps = ModuleType('kiro_crew'), ModuleType('kiro_crew.apps')
        root.apps, apps.backend_sdk = apps, self.sdk
        self.modules = patch.dict(sys.modules, {'kiro_crew':root,'kiro_crew.apps':apps})
        self.modules.start()
        self.addCleanup(self.modules.stop)

    def test_normal_path_keeps_priority_and_environment(self):
        before = os.environ.get('PATH')
        with patch('backend.github.shutil.which',return_value='/chosen/gh'):
            self.assertEqual(gh_executable(),'/trusted/gh')
        self.sdk.vetted_executable.assert_called_once_with('/chosen/gh')
        self.sdk.provider_executable_candidates.assert_not_called()
        self.assertEqual(os.environ.get('PATH'),before)

    def test_gui_path_miss_uses_only_sdk_accepted_candidate(self):
        self.sdk.provider_executable_candidates.return_value = ['/refused/gh','/accepted/gh']
        self.sdk.vetted_executable.side_effect = [None,'/accepted/gh']
        with patch('backend.github.shutil.which',return_value=None):
            self.assertEqual(gh_executable(),'/accepted/gh')
        self.sdk.provider_executable_candidates.assert_called_once_with('gh')

    def test_refused_path_never_falls_back_or_spawns(self):
        self.sdk.vetted_executable.return_value = None
        with patch('backend.github.shutil.which',return_value='/refused/gh'), patch('backend.github.subprocess.run') as run:
            with self.assertRaises(GitHubError) as error:
                gh(['api','user'])
        self.assertEqual(error.exception.code,'gh_executable_refused')
        self.sdk.provider_executable_candidates.assert_not_called()
        run.assert_not_called()

    def test_missing_candidates_and_older_host_fail_closed(self):
        self.sdk.vetted_executable.return_value = None
        with patch('backend.github.shutil.which',return_value=None):
            with self.assertRaises(GitHubError) as error:
                gh_executable()
        self.assertEqual(error.exception.code,'gh_not_found')
        self.sdk.vetted_executable = None
        with patch.dict(os.environ,{'KIROCREW_APP_NAME':'gh-projects-insights'}), patch('backend.github.shutil.which',return_value='/chosen/gh'):
            with self.assertRaises(GitHubError) as error:
                gh_executable()
        self.assertEqual(error.exception.code,'gh_resolver_unavailable')

    def test_standalone_keeps_absolute_path_without_guessing(self):
        self.sdk.vetted_executable = None
        with patch.dict(os.environ,{'KIROCREW_APP_NAME':''}), patch('backend.github.shutil.which',return_value='/chosen/gh'):
            self.assertEqual(gh_executable(),'/chosen/gh')
        with patch('backend.github.shutil.which',return_value=None):
            with self.assertRaises(GitHubError):
                gh_executable()

    def test_existing_but_rejected_candidate_is_not_reported_missing(self):
        self.sdk.vetted_executable.return_value = None
        with patch('backend.github.shutil.which',return_value=None), patch('backend.github.os.path.isfile',return_value=True), patch('backend.github.subprocess.run') as run:
            with self.assertRaises(GitHubError) as error:
                gh(['api','user'])
        self.assertEqual(error.exception.code,'gh_executable_refused')
        run.assert_not_called()

    def test_spawn_timeout_and_nonzero_are_distinct_without_output_leaks(self):
        secret = 'DO_NOT_LEAK_OUTPUT'
        cases = [(FileNotFoundError(2,secret),'gh_spawn_failed'),
                 (PermissionError(13,secret),'gh_spawn_failed'),
                 (subprocess.TimeoutExpired(['gh',secret],90,output=secret,stderr=secret),'gh_timeout'),
                 (subprocess.CompletedProcess([],7,stdout=secret,stderr=secret),'gh_exit_nonzero')]
        for result,code in cases:
            with self.subTest(code=code), patch('backend.github.gh_executable',return_value='/trusted/gh'), patch('backend.github.subprocess.run',side_effect=result if isinstance(result,Exception) else None,return_value=result), self.assertLogs('backend.github',level='WARNING') as logs:
                with self.assertRaises(GitHubError) as error:
                    gh(['api','user'])
            self.assertEqual(error.exception.code,code)
            self.assertNotIn(secret,str(error.exception))
            self.assertNotIn(secret,' '.join(logs.output))

    def test_utf8_json_success_and_invalid_response(self):
        with patch('backend.github.gh_executable',return_value='/trusted/gh'), patch('backend.github.subprocess.run',return_value=subprocess.CompletedProcess([],0,stdout='{"value":"更新"}')) as run:
            self.assertEqual(gh(['api','user']),{'value':'更新'})
        self.assertEqual(run.call_args.args[0],['/trusted/gh','api','user'])
        self.assertEqual(run.call_args.kwargs['encoding'],'utf-8')
        self.assertNotIn('env',run.call_args.kwargs)
        self.assertNotIn('shell',run.call_args.kwargs)
        with patch('backend.github.gh_executable',return_value='/trusted/gh'), patch('backend.github.subprocess.run',return_value=subprocess.CompletedProcess([],0,stdout='DO_NOT_LEAK_OUTPUT')):
            with self.assertRaises(GitHubError) as error:
                gh(['api','user'])
        self.assertEqual(error.exception.code,'gh_invalid_response')
        self.assertNotIn('DO_NOT_LEAK_OUTPUT',str(error.exception))

    def test_resolver_error_is_not_a_spawn_error(self):
        with patch('backend.github.gh_executable',side_effect=OSError('DO_NOT_LEAK_OUTPUT')), patch('backend.github.subprocess.run') as run, self.assertLogs('backend.github',level='WARNING') as logs:
            with self.assertRaises(GitHubError) as error:
                gh(['api','user'])
        self.assertEqual(error.exception.code,'gh_resolver_failed')
        self.assertNotIn('DO_NOT_LEAK_OUTPUT',str(error.exception))
        self.assertNotIn('DO_NOT_LEAK_OUTPUT',' '.join(logs.output))
        run.assert_not_called()
