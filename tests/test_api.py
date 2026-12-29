import json
import threading
import unittest
import tempfile
import os
from pathlib import Path
from http.server import HTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch
from backend import server
from backend.store import Store


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http=HTTPServer(('127.0.0.1',0),server.Handler)
        cls.thread=threading.Thread(target=cls.http.serve_forever,daemon=True);cls.thread.start()
        cls.url=f'http://127.0.0.1:{cls.http.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown();cls.http.server_close();cls.thread.join()

    def test_health(self):
        self.assertEqual(json.load(urlopen(self.url+'/health')),{'status':'ok'})

    def test_logical_project_api_and_restart(self):
        from urllib.parse import urlencode
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            path = Path(folder)/'projects.db'
            with patch.object(server,'authorized',return_value=True), patch.object(server,'STORE',Store(path)):
                config = dict(name='project A', sources=[dict(owner='owner',number=1,kind='user')], iterationField='ITERATION:Sprint', enum='SINGLE_SELECT:チェックポイント')
                saved = json.load(urlopen(Request(self.url+'/api/projects', data=json.dumps(config).encode())))
                server.STORE = Store(path)
                self.assertEqual(json.load(urlopen(self.url+'/api/projects'))['projects'][0], saved)
                data = json.loads((server.ROOT/'fixtures/demo.json').read_text())
                with patch.object(server,'fetch_project',return_value=data), patch.object(server,'resolve',return_value='test'):
                    response = json.load(urlopen(self.url+'/api/project-report?'+urlencode({'id':saved['id']}), timeout=3))
                    self.assertIn('epicBurn',response)
                    self.assertEqual(len(response['observations']),1)
                    self.assertEqual(response['data']['issues'][0]['id'],data['issues'][0]['id'])
                with patch.object(server,'FIXTURE',True):
                    demo = json.load(urlopen(self.url+'/api/project-report?id=demo'))
                self.assertTrue(demo['data']['demo'])
                with self.assertRaises(HTTPError) as e:
                    urlopen(Request(self.url+'/api/projects',data=b'{"name":"bad","sources":[]}'))
                self.assertEqual(e.exception.code,400)

    def test_epic_groups_are_saved_validated_and_reset_with_the_epic_field(self):
        from urllib.parse import urlencode
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            with patch.object(server,'authorized',return_value=True), patch.object(server,'STORE',Store(Path(folder)/'p.db')):
                post=lambda v: json.load(urlopen(Request(self.url+'/api/projects',data=json.dumps(v).encode())))
                old=post(dict(name='legacy',sources=[dict(owner='o',number=1,kind='user')]))
                self.assertEqual(old['epicGroups'],[])  # saved data without the key keeps working
                config=dict(name='g',sources=[dict(owner='o',number=1,kind='user')],enum='SINGLE_SELECT:チェックポイント',iterationField='ITERATION:Sprint',epicGroups=[dict(name='A',epics=['バリデーション','更新'])],epicGroup='A')
                saved=post(config)
                self.assertEqual(json.load(urlopen(self.url+'/api/projects'))['projects'][-1]['epicGroups'],saved['epicGroups'])
                data=json.loads((server.ROOT/'fixtures/demo.json').read_text())
                with patch.object(server,'fetch_project',return_value=data), patch.object(server,'resolve',return_value='t'):
                    r=json.load(urlopen(self.url+'/api/project-report?'+urlencode({'id':saved['id']}),timeout=3))
                    self.assertEqual(r['epicGroups'],['A'])
                    self.assertIn('groupReport',r)
                bad=dict(config,epicGroups=[dict(name='A',epics=[])])
                with self.assertRaises(HTTPError) as e:
                    urlopen(Request(self.url+'/api/projects',data=json.dumps(bad).encode()))
                self.assertEqual(e.exception.code,400)
                changed=post(dict(saved,enum='SINGLE_SELECT:Status'))
                self.assertEqual(changed['epicGroup'],'')

    def test_unsigned_denied(self):
        with self.assertRaises(HTTPError) as e:urlopen(self.url+'/api/report')
        self.assertEqual(e.exception.code,401)

    def test_github_timeout_is_502_with_a_safe_code(self):
        import subprocess
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder)/'test.db')
            store.save_project(dict(id='p',name='Test',sources=[dict(owner='owner',kind='user',number=1)]))
            with patch.object(server,'authorized',return_value=True), patch.object(server,'STORE',store), patch('backend.github.gh_executable',return_value='/trusted/gh'), patch('backend.github.subprocess.run',side_effect=subprocess.TimeoutExpired(['gh','hidden'],90,stderr='DO_NOT_LEAK_OUTPUT')):
                with self.assertRaises(HTTPError) as error:
                    urlopen(self.url+'/api/project-report?id=p')
            self.assertEqual(error.exception.code,502)
            result = json.load(error.exception)
            self.assertEqual(result['code'],'gh_timeout')
            self.assertNotIn('DO_NOT_LEAK_OUTPUT',result['error'])

    def test_saved_project_is_normal_and_does_not_replace_settings(self):
        from urllib.parse import urlencode
        fixture = json.loads((server.ROOT/'fixtures/demo-project.json').read_text())
        data = fixture['data']
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder)/'test.db')
            saved = dict(id='keep', name='Keep', sources=[dict(owner='owner',kind='user',number=1)])
            store.save_project(saved)
            # An isolated transport fixture; no host auth or production config changes.
            with patch.object(server,'authorized',return_value=True), patch.object(server,'FIXTURE',False), patch.object(server,'STORE',store), patch.object(server,'resolve',return_value='receipt') as resolve, patch.object(server,'fetch_project',return_value=data) as fetch, patch.object(server,'merge_projects',side_effect=lambda parts:parts[0]), patch.object(server,'fetch_repository_milestones',return_value=dict(milestones=[],issues=[])):
                listing = json.load(urlopen(self.url+'/api/projects'))
                self.assertEqual(listing['projects'], [saved])
                self.assertIs(listing['fixture'],False)
                self.assertNotIn('projectTemplate',listing)
                # No built-in Project13/demo entry is offered; the id is just an unknown project.
                with self.assertRaises(HTTPError) as demo_id:
                    urlopen(self.url+'/api/project-report?id=demo')
                self.assertEqual(demo_id.exception.code,404)
                template = dict(name='Test',sources=[dict(owner='imishinist',number=13,kind='user')],repos=['https://github.com/demo/api','https://github.com/demo/web'],iterationField='ITERATION:Sprint',numeric='',enum='SINGLE_SELECT:Checkpoint',statusField='SINGLE_SELECT:Status',milestoneRepo='https://github.com/demo/api')
                with self.assertRaises(HTTPError) as missing:
                    urlopen(self.url+'/api/project-report?id=test-resources')
                self.assertEqual(missing.exception.code,404)
                # Override receipt field names for this explicit synthetic fixture.
                config = dict(template, **{k:v for k,v in fixture['selection'].items() if k in ('repos','iterationField','enum','statusField','milestoneRepo','milestone')})
                created = json.load(urlopen(Request(self.url+'/api/projects',data=json.dumps(config).encode())))
                self.assertNotEqual(created['id'],'test-resources')
                selection = dict(numeric='NUMBER:ストーリーポイント', iteration='demo-i5')
                path = '/api/project-report?'+urlencode(dict(id=created['id'],selection=json.dumps(selection)))
                points = json.load(urlopen(self.url+path))
                self.assertEqual(points['scopes']['unit'],'ストーリーポイント')
                selection['numeric'] = ''
                counts = json.load(urlopen(self.url+'/api/project-report?'+urlencode(dict(id=created['id'],selection=json.dumps(selection)))))
                self.assertNotEqual(points['report']['total'],counts['report']['total'])
                self.assertEqual(fetch.call_count,1)
                json.load(urlopen(self.url+path+'&refresh=1'))
                self.assertEqual(fetch.call_count,2)
                resolve.assert_called_with('imishinist',13,'user')
                self.assertEqual(store.projects(),[saved,created])
                changed = dict(created,name='Edited',numeric='',iteration='old',epic='old',milestone='old',repos=['https://github.com/demo/api'],enum='SINGLE_SELECT:Status',milestoneRepo='https://github.com/demo/api')
                updated = json.load(urlopen(Request(self.url+'/api/projects',data=json.dumps(changed).encode())))
                self.assertEqual(updated['id'],created['id'])
                self.assertEqual([updated[k] for k in ('iteration','epic','milestone')],['','',''])
                server.STORE = Store(Path(folder)/'test.db')
                self.assertEqual(server.STORE.projects(),[saved,updated])
                again = json.load(urlopen(self.url+'/api/project-report?'+urlencode(dict(id=updated['id']))))
                self.assertEqual(again['scopes']['releaseRepo'],'demo/api')
                self.assertEqual(again['scopes']['unit'],'issue件数')
                self.assertEqual(fetch.call_count,2)  # Recompute config over the same raw-source cache.
                # A different source must use a different cache; keep the original settings and data.
                fetch.return_value = dict(data,title='Changed source')
                moved = dict(updated,sources=[dict(owner='imishinist',number=14,kind='user')])
                moved = json.load(urlopen(Request(self.url+'/api/projects',data=json.dumps(moved).encode())))
                moved_report = json.load(urlopen(self.url+'/api/project-report?'+urlencode(dict(id=moved['id']))))
                self.assertEqual(moved_report['data']['title'],'Changed source')
                resolve.assert_called_with('imishinist',14,'user')
                self.assertEqual(fetch.call_count,3)
                self.assertEqual(server.STORE.projects(),[saved,moved])

    def test_slow_sync_returns_202_then_200_without_duplicate_start(self):
        import time
        from urllib.parse import urlencode
        data = json.loads((server.ROOT/'fixtures/demo-project.json').read_text())['data']
        release, started = threading.Event(), []
        def slow(_id):
            started.append(1)
            release.wait(10)
            return data
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder)/'test.db')
            store.save_project(dict(id='p',name='Test',sources=[dict(owner='owner',kind='user',number=1)]))
            url = self.url+'/api/project-report?'+urlencode({'id':'p'})
            with patch.object(server,'authorized',return_value=True), patch.object(server,'FIXTURE',False), patch.object(server,'STORE',store), patch.object(server,'SYNC_WAIT',0.05), patch.object(server,'resolve',return_value='x'), patch.object(server,'merge_projects',side_effect=lambda parts:parts[0]), patch.object(server,'fetch_project',side_effect=slow):
                for _ in range(3):
                    with urlopen(url) as pending:
                        self.assertEqual(pending.status,202)
                        body = json.load(pending)
                    self.assertTrue(body['syncing'])
                    self.assertIn('startedAt',body)
                self.assertEqual(len(started),1)  # one background sync for the key
                release.set()
                for _ in range(100):
                    if not store.jobs: break
                    time.sleep(0.05)
                done = json.load(urlopen(url))
                self.assertIn('epicBurn',done)
                self.assertEqual(len(started),1)  # served from cache

    def test_expired_cache_is_returned_stale_while_resync_runs(self):
        release = threading.Event()
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder)/'test.db')
            store.sync('k',lambda:{'v':1})
            def load():
                release.wait(10)
                return {'v':2}
            expired = store.cached('k')[0]
            with store.connect() as db:
                db.execute('UPDATE cache SET at=? WHERE key=?',(expired-1000,'k'))
            stale = store.sync_async('k',load,wait=0.05)
            self.assertTrue(stale['stale'])
            self.assertEqual(stale['data'],{'v':1})
            release.set()
            self.assertEqual(store.sync_async('k',load,wait=5)['data']['v'],2)

    def test_validation_reason_only_for_our_own_messages(self):
        with patch.object(server,'authorized',return_value=True):
            with self.assertRaises(HTTPError) as own:
                urlopen(Request(self.url+'/api/goals',data=json.dumps(dict(project='p',field='f',checkpoint='c',month='2026-13',amount=1)).encode()))
            self.assertIn('月が不正です。',json.load(own.exception)['error'])
            with self.assertRaises(HTTPError) as raw:
                urlopen(Request(self.url+'/api/goals',data=json.dumps(dict(project='p',field='f',checkpoint='c',month='2026-01')).encode()))
            self.assertEqual(json.load(raw.exception)['error'],'入力を確認してください。')

    def test_fixture_server_lists_fixture_flag_and_no_template(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            with patch.object(server,'FIXTURE',True), patch.object(server,'STORE',Store(Path(folder)/'test.db')), patch.object(server,'fetch_project') as fetch:
                listing = json.load(urlopen(self.url+'/api/projects'))
                self.assertIs(listing['fixture'],True)
                self.assertNotIn('projectTemplate',listing)
                with self.assertRaises(HTTPError) as error:
                    urlopen(self.url+'/api/project-report?id=test-resources')
                self.assertEqual(error.exception.code,404)
                fetch.assert_not_called()

    def test_payload_limit(self):
        req=Request(self.url+'/api/goals',data=b'x'*65537)
        with self.assertRaises(HTTPError) as e:urlopen(req)
        self.assertEqual(e.exception.code,413)

    def test_invalid_goal(self):
        with patch.object(server,'authorized',return_value=True):
            for month in ('2026-13','0000-01'):
                with self.subTest(month=month):
                    body=dict(project='demo',field='checkpoint',checkpoint='更新',month=month,amount=3)
                    req=Request(self.url+'/api/goals',data=json.dumps(body).encode())
                    with self.assertRaises(HTTPError) as e:urlopen(req)
                    self.assertEqual(e.exception.code,400)

    def test_demo_write_denied(self):
        with patch.object(server,'FIXTURE',True):
            with self.assertRaises(HTTPError) as e:urlopen(Request(self.url+'/api/goals',data=b'{}'))
            self.assertEqual(e.exception.code,403)

    def test_goal_save_and_read(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            with patch.object(server,'authorized',return_value=True), patch.object(server,'STORE',Store(Path(folder)/'test.db')):
                body={'project':'demo','field':'checkpoint','checkpoint':'更新','month':'2027-01','amount':7}
                self.assertEqual(json.load(urlopen(Request(self.url+'/api/goals',data=json.dumps(body).encode()))),{'saved':True})
                from urllib.parse import urlencode
                path='/api/report?'+urlencode({'demo':'true','selection':json.dumps({'enum':'checkpoint'})})
                with patch.object(server,'FIXTURE',True):
                    response=json.load(urlopen(self.url+path))
                saved=next(g for g in response['report']['goals'] if g['checkpoint']=='更新' and g['month']=='2027-01')
                self.assertEqual(saved['amount'],7)
                self.assertEqual(response['observations'],[])
