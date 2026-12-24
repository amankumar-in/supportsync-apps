"""python3 server/release_test.py: the order of a release, and that every failure stops it. The host, the server and git are made up."""
import contextlib, importlib.util, io, json, os, unittest

spec = importlib.util.spec_from_file_location('release', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'release.py'))
OLD, NOW, NEW = 'a' * 40, 'b' * 40, 'c' * 40


class Release(unittest.TestCase):
    def go(self, *args, broken=(), log=(), old_script='one', same=()):
        r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r); done = []; r.WAIT = 0; r.args = list(args); r.DRY = False; r.HERE = r.QUIET = args[0] == 'newest'
        r.S = {k: k for k in ('COOLIFY_URL', 'COOLIFY_API_TOKEN', 'COOLIFY_SSH', 'COOLIFY_DB_UUID', 'API_ADDRESS', 'WEB_ADDRESS')} | {'COOLIFY_API_APP_UUID': 'api', 'COOLIFY_WEB_APP_UUID': 'web'}
        apps = {a: {'git_commit_sha': NOW, 'settings': {}} for a in ('api', 'web')}; kept = [json.dumps(x) for x in log]

        def coolify(path, method='GET', body=None):
            if path.startswith('/deploy?'): app = path.split('=')[1]; done.append(f'start {app} {apps[app]["git_commit_sha"][0]}'); return {'deployments': [{'deployment_uuid': app}]}
            if path.startswith('/deployments/'): return {'status': 'failed' if path.split('/')[-1] in broken else 'finished'}
            app = apps[path.split('/')[-1]]
            if method == 'PATCH':
                if 'health_check_path' in body: done.append('settings ' + path.split('/')[-1])
                body = dict(body); grace = body.pop('stop_grace_period', None); app.update(body)
                if grace and 'grace' not in broken: app['settings']['stop_grace_period'] = grace
            return app

        def host(script, tty=False):
            if 'pg_dump' in script: done.append('backup'); return (1, 'counts differ: o_member: 0 of 96', '') if 'backup' in broken else (0, 'BACKUP OK here', '')
            if 'go-back.js' in script: done.append('keys'); return (1, '', 'no') if 'keys' in broken else (0, '', '')
            if 'docker rmi' in script: done.append('tidy ' + ''.join(sorted(x for x in 'abc' if x * 40 in script))); return 0, '8G free', ''
            if script.startswith('printf'): kept.append(json.dumps({'ok': '"ok": true' in script, 'what': script.split('"what": "')[1].split('"')[0]})); return 0, '', ''
            return 0, '\n'.join(kept), ''

        def git(*a, ok=False):
            if a[0] == 'rev-parse' and 'go-back' in a[-1]: return {OLD: old_script}.get(a[-1].split(':')[0], 'one')
            if a[0] == 'rev-parse': return {'origin/main': NEW}.get(a[-1].split('^')[0], a[-1].split('^')[0])
            if a[0] == 'diff': return '' if a[-1] in same else None
            if a[0] == 'fetch' and 'fetch' in broken: return None
            return ''
        r.coolify, r.host, r.git = coolify, host, git; r.checked = lambda c: done.append('checks'); r.answers = lambda *a, **k: 500 if 'outside' in broken else 200; out = io.StringIO(); code = 0
        with contextlib.redirect_stdout(out):
            try: r.main()
            except SystemExit as e: code = e.code
        return code, done, out.getvalue(), kept

    def test_order(self):
        code, done, _, kept = self.go('release')
        self.assertEqual((code, done), (0, ['checks', 'backup', 'settings api', 'settings web', 'start api c', 'start web c', 'tidy bc'])); self.assertIn(f'released {NEW} before it {NOW}', kept[-1])

    def test_a_failure_stops_it(self):
        for what, last in (('backup', 'backup'), ('grace', 'settings api'), ('api', 'start api c'), ('web', 'start web c'), ('outside', 'start web c')):
            with self.subTest(what): code, done, out, _ = self.go('release', broken=(what,)); self.assertEqual((code, done[-1]), (1, last)); self.assertIn('STOPPED', out)

    def test_way_back(self):
        log = [{'ok': True, 'what': f'released {NOW} before it {OLD}'}]
        self.assertEqual(self.go('back', log=log)[:2], (0, ['backup', 'settings api', 'settings web', 'start api a', 'start web a']))
        for script in (None, 'another'): self.assertEqual(self.go('back', log=log, old_script=script)[1][:3], ['backup', 'keys', 'settings api'])
        self.assertEqual(self.go('back', log=log, old_script=None, broken=('keys',))[:2], (1, ['backup', 'keys']))
        # Back already: the version before the last release is the one that runs, and nothing starts again.
        self.assertEqual(self.go('back', log=[{'ok': True, 'what': f'released {NEW} before it {NOW}'}])[:2], (1, []))

        # A version that was tried is not started again by the timer, also after a way back.
        self.assertEqual(self.go('newest', log=[{'ok': True, 'what': f'trying {NEW}'}])[:2], (0, []))

    def test_every_push(self):
        code, done, _, kept = self.go('newest'); self.assertEqual((code, done), (0, ['settings api', 'settings web', 'start api c', 'start web c', 'tidy bc']))
        self.assertEqual([json.loads(x)['what'] for x in kept], [f'trying {NEW}', f'released {NEW} before it {NOW}'])
        self.assertEqual(self.go('newest', same=('api',))[1], ['settings api', 'settings web', 'start web c', 'tidy bc']); self.assertEqual(self.go('newest', same=('api', 'web'))[1], [])
        self.assertEqual(self.go('newest', broken=('fetch',))[:2], (0, []))
        code, done, _, kept = self.go('newest', broken=('api',)); self.assertEqual((code, done[-1]), (1, 'start api c')); self.assertEqual(self.go('newest', log=[json.loads(x) for x in kept])[1], [])


if __name__ == '__main__': unittest.main()
