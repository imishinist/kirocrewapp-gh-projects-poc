import json
import sqlite3
import time
import threading
from pathlib import Path


class Syncing(Exception):
    """A background sync is running and no usable cached value exists yet."""
    def __init__(self, key, started_at):
        super().__init__(key)
        self.key = key
        self.started_at = started_at


class Job:
    def __init__(self):
        self.started_at = time.time()
        self.done = threading.Event()
        self.result = None
        self.error = None


class Store:
    def __init__(self, path):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).parent.chmod(0o700)
        self.path = str(path)
        self.sync_lock = threading.Lock()
        self.jobs_lock = threading.Lock()
        self.jobs = {}
        self.retry_after = {}
        self.failures = {}
        with self.connect() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, at REAL, value TEXT);
                CREATE TABLE IF NOT EXISTS snapshots (project TEXT, at REAL, value TEXT);
                CREATE TABLE IF NOT EXISTS goals (project TEXT, field TEXT, checkpoint TEXT, month TEXT, amount INTEGER,
                PRIMARY KEY(project,field,checkpoint,month));
                CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS planned (project TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(project,key));''')
        Path(path).chmod(0o600)

    def connect(self):
        return sqlite3.connect(self.path, timeout=10)

    def projects(self):
        with self.connect() as db:
            return [json.loads(row[0]) for row in db.execute('SELECT value FROM projects ORDER BY rowid')]

    def save_project(self, value):
        with self.connect() as db:
            db.execute('INSERT INTO projects VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value', (value['id'], json.dumps(value)))

    def cached(self, key):
        with self.connect() as db:
            row = db.execute('SELECT at,value FROM cache WHERE key=?', (key,)).fetchone()
        return (row[0], json.loads(row[1])) if row else None

    def sync(self, key, load, ttl=300):
        # Keep health requests responsive while coalescing expensive syncs.
        with self.sync_lock:
            return self._sync(key, load, ttl)

    def sync_async(self, key, load, ttl=300, wait=8):
        """Run an expired sync in a background thread (one per key), wait up to `wait` seconds.

        Finished in time: the fresh packet. Otherwise an expired cache is returned
        stale (ttl>0) or Syncing is raised (no cache, or an explicit refresh with ttl=0).
        A failed background sync raises its error to the request that waited for it,
        and later requests see it through the retry_after logic of _sync.
        Each call uses its own sqlite connection, so threads share no connection.
        """
        cached = self.cached(key)
        if cached and ttl > 0 and time.time() - cached[0] < ttl:
            return dict(data=cached[1], syncedAt=cached[0], stale=False)
        with self.jobs_lock:
            job = self.jobs.get(key)
            if job is None:
                if self.retry_after.get(key, 0) > time.time():
                    return self._sync(key, load, ttl)  # cheap: returns stale or raises the saved failure
                job = self.jobs[key] = Job()
                threading.Thread(target=self._run, args=(key, load, ttl, job), daemon=True).start()
        if job.done.wait(wait):
            if job.error:
                raise job.error
            return job.result
        if cached and ttl > 0:
            return dict(data=cached[1], syncedAt=cached[0], stale=True, refreshing=True, warning='最新データを同期中です。前回データを表示しています。')
        raise Syncing(key, job.started_at)

    def _run(self, key, load, ttl, job):
        try:
            job.result = self._sync(key, load, ttl)
        except BaseException as exc:
            job.error = exc
        finally:
            with self.jobs_lock:
                self.jobs.pop(key, None)
            job.done.set()

    def _sync(self, key, load, ttl):
        cached = self.cached(key)
        if cached and time.time() - cached[0] < ttl:
            return dict(data=cached[1], syncedAt=cached[0], stale=False)
        if self.retry_after.get(key, 0) > time.time():
            if cached:
                return dict(data=cached[1], syncedAt=cached[0], stale=True, warning='同期失敗。前回データを表示。5分の待機後に再試行します。')
            raise self.failures[key]
        try:
            value = load()
        except Exception as exc:
            self.retry_after[key] = time.time() + 300
            self.failures[key] = exc
            if cached:
                return dict(data=cached[1], syncedAt=cached[0], stale=True, warning='同期失敗。前回データを表示。5分の待機後に再試行します。')
            raise
        self.retry_after.pop(key, None)
        self.failures.pop(key, None)
        now = time.time()
        with self.connect() as db:
            # Only a complete fetch may replace the cache and create a snapshot.
            db.execute('INSERT OR REPLACE INTO cache VALUES(?,?,?)', (key, now, json.dumps(value)))
            db.execute('INSERT INTO snapshots VALUES(?,?,?)', (key, now, json.dumps(value)))
        return dict(data=value, syncedAt=now, stale=False)

    def get_plan(self, project, key):
        with self.connect() as db:
            row = db.execute('SELECT value FROM planned WHERE project=? AND key=?', (project, key)).fetchone()
        return json.loads(row[0]) if row else None

    def put_plan(self, project, key, value):
        # Idempotent: the same final value is written by concurrent requests.
        with self.connect() as db:
            db.execute('INSERT OR REPLACE INTO planned VALUES(?,?,?)', (project, key, json.dumps(value)))

    def goals(self, project, field):
        with self.connect() as db:
            return [dict(checkpoint=r[0], month=r[1], amount=r[2]) for r in db.execute('SELECT checkpoint,month,amount FROM goals WHERE project=? AND field=? ORDER BY month', (project,field))]

    def save_goal(self, project, field, checkpoint, month, amount):
        with self.connect() as db:
            db.execute('INSERT OR REPLACE INTO goals VALUES(?,?,?,?,?)', (project,field,checkpoint,month,amount))

    def observations(self, project):
        with self.connect() as db:
            rows = db.execute('SELECT at,value FROM snapshots WHERE project=? ORDER BY at DESC LIMIT 1000', (project,)).fetchall()
        result = []
        for at, value in reversed(rows):
            data = json.loads(value)
            result.append(dict(at=at, fields=[f['id'] for f in data.get('fields', [])], issues=[dict(id=i['id'], fields=i['fields'], state=i['state'], repo=i.get('repo', '')) for i in data['issues']]))
        return result
