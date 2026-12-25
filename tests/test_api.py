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
                demo = json.load(urlopen(self.url+'/api/project-report?id=demo'))
                self.assertTrue(demo['data']['demo'])
                with self.assertRaises(HTTPError) as e:
                    urlopen(Request(self.url+'/api/projects',data=b'{"name":"bad","sources":[]}'))
                self.assertEqual(e.exception.code,400)

    def test_unsigned_denied(self):
        with self.assertRaises(HTTPError) as e:urlopen(self.url+'/api/report')
        self.assertEqual(e.exception.code,401)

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
        with patch.object(server,'DEMO',True):
            with self.assertRaises(HTTPError) as e:urlopen(Request(self.url+'/api/goals',data=b'{}'))
            self.assertEqual(e.exception.code,403)

    def test_goal_save_and_read(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            with patch.object(server,'authorized',return_value=True), patch.object(server,'STORE',Store(Path(folder)/'test.db')):
                body={'project':'demo','field':'checkpoint','checkpoint':'更新','month':'2027-01','amount':7}
                self.assertEqual(json.load(urlopen(Request(self.url+'/api/goals',data=json.dumps(body).encode()))),{'saved':True})
                from urllib.parse import urlencode
                path='/api/report?'+urlencode({'demo':'true','selection':json.dumps({'enum':'checkpoint'})})
                response=json.load(urlopen(self.url+path))
                saved=next(g for g in response['report']['goals'] if g['checkpoint']=='更新' and g['month']=='2027-01')
                self.assertEqual(saved['amount'],7)
                self.assertEqual(response['observations'],[])
