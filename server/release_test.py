"""python3 server/release_test.py: the order of a release, and that every failure stops it. The host, the server and git are made up."""
import contextlib, importlib.util, io, json, os, unittest

spec = importlib.util.spec_from_file_location('release', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'release.py'))
OLD, NOW, NEW = 'a' * 40, 'b' * 40, 'c' * 40


class Release(unittest.TestCase):
    def go(self, *args, broken=(), before=OLD, old_script='one'):
        r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r); done = []; r.WAIT = 0; r.args = list(args); r.DRY = False
        r.S = {k: k for k in ('COOLIFY_URL', 'COOLIFY_API_TOKEN', 'COOLIFY_SSH', 'COOLIFY_DB_UUID', 'API_ADDRESS', 'WEB_ADDRESS')} | {'COOLIFY_API_APP_UUID': 'api', 'COOLIFY_WEB_APP_UUID': 'web'}
        apps = {a: {'git_commit_sha': NOW, 'settings': {}} for a in ('api', 'web')}; ran = {a: [NOW, before] for a in ('api', 'web')}; kept = []

        def coolify(path, method='GET', body=None):
            if path.startswith('/deployments/applications/'): return {'deployments': [{'status': 'failed', 'commit': 'f' * 40}] + [{'status': 'finished', 'commit': x} for x in ran[path.split('/')[-1].split('?')[0]] if x]}
            if path.startswith('/deploy?'): app = path.split('=')[1]; ran[app].insert(0, apps[app]['git_commit_sha']); done.append(f'start {app} {apps[app]["git_commit_sha"][0]}'); return {'deployments': [{'deployment_uuid': app}]}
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
            return ''
        r.coolify, r.host, r.git = coolify, host, git; r.checked = lambda c: done.append('checks'); r.answers = lambda *a, **k: 500 if 'outside' in broken else 200; out = io.StringIO(); code = 0
        with contextlib.redirect_stdout(out):
            try: r.main()
            except SystemExit as e: code = e.code
        if not code: self.assertTrue(args[0] == 'show' or {a['git_commit_sha'] for a in apps.values()} == {'HEAD'})  # follows main again
        return code, done, out.getvalue(), kept

    def test_order(self):
        code, done, _, kept = self.go('release')
        self.assertEqual((code, done), (0, ['checks', 'backup', 'settings api', 'settings web', 'start api c', 'start web c', 'tidy abc'])); self.assertIn(f'released {NEW} before it {NOW}', kept[-1])

    def test_a_failure_stops_it(self):
        for what, last in (('backup', 'backup'), ('grace', 'settings api'), ('api', 'start api c'), ('web', 'start web c'), ('outside', 'start web c')):
            with self.subTest(what): code, done, out, _ = self.go('release', broken=(what,)); self.assertEqual((code, done[-1]), (1, last)); self.assertIn('STOPPED', out)

    def test_way_back(self):
        self.assertEqual(self.go('back')[:2], (0, ['backup', 'settings api', 'settings web', 'start api a', 'start web a']))
        for script in (None, 'another'): self.assertEqual(self.go('back', old_script=script)[1][:3], ['backup', 'keys', 'settings api'])
        self.assertEqual(self.go('back', old_script=None, broken=('keys',))[:2], (1, ['backup', 'keys']))
        self.assertEqual(self.go('back', before=None)[:2], (1, []))

    def test_without_a_backup(self):
        import sys; was = sys.argv; sys.argv = [*was, '--without-backup=the owner said so']
        try: code, done, _, kept = self.go('release')
        finally: sys.argv = was
        self.assertEqual((code, done[:2]), (0, ['checks', 'settings api'])); self.assertIn('the owner said so', kept[0])


if __name__ == '__main__': unittest.main()
