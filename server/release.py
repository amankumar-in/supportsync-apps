#!/usr/bin/env python3
"""Release and way back, one command each. Every step has to succeed before the next one starts; the first failure stops it and says where things stand.

  python3 server/release.py release [commit]   backup, then server and pages of that commit (without one: origin/main)
  python3 server/release.py back [commit]      the version that ran before the last release (or that commit)
  python3 server/release.py show               what runs, what ran before, and what a way back would do
  python3 server/release.py automatic on|off   the server looks at main every minute and puts online what is new, without waiting for the checks
  A release needs the checks of that commit to have succeeded. In an emergency: --without-checks="reason", which is written down.
  When the owner says that a release needs no backup: --without-backup="reason", which is written down. --keep-images leaves the older images on the server.
  Add --dry to release or back: every check runs and every step is named, nothing is changed.

Needs .env, or ~/.config/secrets.env, with COOLIFY_URL, COOLIFY_API_TOKEN, COOLIFY_API_APP_UUID, COOLIFY_WEB_APP_UUID, COOLIFY_SSH and the addresses API_ADDRESS and WEB_ADDRESS.
After a way back, or when a version did not start, the server leaves main alone until something newer is on it.
Nobody deploys in another way. The list of releases is kept on the server beside the backups."""
import base64, json, os, re, shlex, subprocess, sys, time, urllib.error, urllib.request

ROOT = os.environ.get('RELEASE_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEPT = '/data/supportsync-backups'
S = {}
for file in (os.path.join(ROOT, '.env'), os.path.expanduser('~/.config/secrets.env'), os.environ.get('RELEASE_ENV', '')):
    if file and os.path.exists(file):
        for line in open(file):
            m = re.match(r'\s*(?:export\s+)?([A-Z0-9_]+)=(.*)', line)
            if m: S[m[1]] = m[2].strip().strip('\'"')
DRY = '--dry' in sys.argv
args = [a for a in sys.argv[1:] if not a.startswith('--')]
WAIT = 10
HERE = '--on-the-server' in sys.argv  # started by the timer on the server itself
QUIET = HERE  # what fails before something was started is tried again a minute later and not written down


def stop(why):
    print('STOPPED:', why); report(False, why); sys.exit(1)


def need(name):
    if not S.get(name): print('STOPPED:', name, 'is missing in .env'); sys.exit(1)
    return S[name]


def git(*a, ok=False):
    r = subprocess.run(['git', '-C', ROOT, *a], capture_output=True, text=True)
    if r.returncode and not ok: stop('git ' + a[0] + ': ' + r.stderr.strip()[:200])
    return r.stdout.strip() if not r.returncode else None


def host(script, tty=False):
    """Runs a script on the server as root. Its exit code counts."""
    r = subprocess.run(['bash', '-s'] if HERE else ['ssh', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=5', need('COOLIFY_SSH'), 'sudo -n bash -s'], input='set -euo pipefail\n' + script, capture_output=True, text=True)
    return r.returncode, r.stdout.strip(), r.stderr.strip()


def coolify(path, method='GET', body=None):
    req = urllib.request.Request(need('COOLIFY_URL').rstrip('/') + '/api/v1' + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Bearer ' + need('COOLIFY_API_TOKEN'), 'User-Agent': 'supportsync-release', 'Content-Type': 'application/json', 'Accept': 'application/json'})
    try: return json.loads(urllib.request.urlopen(req, timeout=30).read() or b'{}')
    except urllib.error.HTTPError as e: stop(f'the host refused {method} {path.split("?")[0]} with {e.code}')
    except (OSError, ValueError) as e: stop(f'the host did not answer: {type(e).__name__}')


def curl(url, headers=None, method='GET'):
    """Through curl, which knows the certificates of the computer; not every Python does."""
    r = subprocess.run(['curl', '-s', '-m', '20', '-X', method, '-A', 'supportsync-release', '-w', '\n%{http_code}', *[x for k, v in (headers or {}).items() for x in ('-H', f'{k}: {v}')], url], capture_output=True, text=True)
    body, _, code = r.stdout.rpartition('\n'); return int(code or 0), body


def answers(url, headers=None, method='GET'): return curl(url, headers, method)[0]


def report(ok, what):
    """One line in the list of releases on the server. A failure there is told and stops nothing."""
    if DRY or (QUIET and not ok) or not S.get('COOLIFY_SSH'): return
    code, _, err = host(f'printf "%s\\n" {shlex.quote(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "ok": ok, "what": what[:300]}))} >> {KEPT}/releases.log')
    if code: print('The list of releases could not be written:', err[:150])


def running(app): return coolify('/applications/' + need(app)).get('git_commit_sha')


def deploy(app, commit):
    name = 'server' if 'API' in app else 'pages'; uuid = need(app)
    coolify('/applications/' + uuid, 'PATCH', {'git_commit_sha': commit})
    if running(app) != commit: stop(f'the {name} did not take the commit; nothing was started')
    started = coolify('/deploy?uuid=' + uuid, 'POST'); job = ((started.get('deployments') or [{}])[0]).get('deployment_uuid')
    if not job: stop(f'the release of the {name} did not start')
    for _ in range(120):
        time.sleep(WAIT); d = coolify('/deployments/' + job)
        if d.get('status') in ('finished', 'failed', 'cancelled', 'cancelled-by-user'): break
    # The host starts the new version, waits until it reports healthy, and only then moves the traffic. When it does not get healthy, the earlier one goes on.
    if d.get('status') != 'finished': stop(f'the {name} ended with "{d.get("status")}"; the version before it goes on running')
    print(f'{name}: {commit[:9]} runs since {time.strftime("%H:%M:%SZ", time.gmtime())}', flush=True)


def settings(commit):
    """What the host has to know travels with the release, so that it never keeps an older setting.
    A new version takes over only after it answers at its health address; until then, and when it never does, the running one stays.
    The one that is replaced has 40 seconds to finish what it began (api/src/lib/leaving.ts)."""
    conf = git('show', f'{commit}:web/server/site.conf') + '\n'  # which pages other websites may show inside themselves, what is cached
    for app, path, start, more in (('COOLIFY_API_APP_UUID', '/health', 300, {}), ('COOLIFY_WEB_APP_UUID', '/up', 10, {'custom_nginx_configuration': base64.b64encode(conf.encode()).decode()})):
        want = {'health_check_enabled': True, 'health_check_path': path, 'health_check_return_code': 200, 'health_check_interval': 5, 'health_check_timeout': 5, 'health_check_retries': 10, 'health_check_start_period': start}
        coolify('/applications/' + need(app), 'PATCH', {**want, 'stop_grace_period': 40, **more})
        has = coolify('/applications/' + need(app)); missing = [k for k, v in want.items() if has.get(k) != v] + ([] if (has.get('settings') or {}).get('stop_grace_period') == 40 else ['stop_grace_period'])
        if missing: stop('the host did not take these settings: ' + ', '.join(missing) + '; nothing was started')


def tidy():
    """Every release leaves about 1.5 GB of images behind, and a full disk stops the databases. What runs and the last three releases stay, so that a way back builds nothing."""
    if any(running(a) is None for a in ('COOLIFY_API_APP_UUID', 'COOLIFY_WEB_APP_UUID')): return
    seen = [x for e in reversed(entries()) if e['ok'] for x in re.findall(r'\b[0-9a-f]{40}\b', e['what'])]
    keep = list(dict.fromkeys([running('COOLIFY_API_APP_UUID'), running('COOLIFY_WEB_APP_UUID'), *seen]))[:4]
    code, out, _ = host('\n'.join(f'''docker images {need(a)} --format '{{{{.Repository}}}}:{{{{.Tag}}}}' | grep -vE ':({"|".join(keep)})$' | xargs -r docker rmi >/dev/null 2>&1 || true''' for a in ('COOLIFY_API_APP_UUID', 'COOLIFY_WEB_APP_UUID')) + "\ndf -h / | tail -1 | awk '{print $4 \" free, \" $5 \" used\"}'")
    print('server disk:', out if not code else 'older images were not removed')


def look():
    api, web = need('API_ADDRESS').rstrip('/'), need('WEB_ADDRESS').rstrip('/')
    wrong = []
    for _ in range(6):
        wrong = [what for what, good in (
            ('the health check', answers(api + '/health') == 200),
            ('the browser\'s first question', answers(api + '/api/meta', {'Origin': web, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type,x-agency-id'}, 'OPTIONS') in (200, 204)),
            ('the sign-in page', answers(web + '/sign-in') == 200), ('the member website', answers(web + '/my') == 200)) if not good]
        if not wrong: print('looked at from outside: health, sign-in page, member website: all answer'); return
        time.sleep(WAIT)
    stop('no good answer from ' + ', '.join(wrong) + '. Way back: python3 server/release.py back')


def backup():
    """A full copy, restored once beside the original and counted. Without equal counts there is no release."""
    reason = next((a.split('=', 1)[1].strip() for a in sys.argv[1:] if a.startswith('--without-backup=')), '')
    if reason: print(f'no backup: {reason}', flush=True); report(True, f'without a backup ({reason})'); return
    code, out, err = host(open(os.path.join(ROOT, 'server/backup/before-release.sh')).read().replace('@DB@', need('COOLIFY_DB_UUID')).replace('@APP@', need('COOLIFY_API_APP_UUID')).replace('@KEPT@', KEPT))
    last = out.splitlines()[-1] if out else ''
    if code or not last.startswith('BACKUP OK'): stop('the backup did not succeed, nothing was released. ' + (last or err.splitlines()[-1] if err else last)[:200])
    print(last, flush=True)


def entries():
    code, out, err = host(f'touch {KEPT}/releases.log; cat {KEPT}/releases.log')
    if code: stop('the list of releases cannot be read: ' + err[:150])
    return [json.loads(x) for x in out.splitlines() if x.startswith('{')]


def previous(now):
    """The version before the last release. After a way back that version runs already, and there is nothing before it."""
    was = next((x['what'].split()[-1] for x in reversed(entries()) if x['ok'] and x['what'].startswith('released ')), None)
    return was if was != now else None


def checked(commit):
    """The checks of this very commit on GitHub (.github/workflows/checks.yml): packages, images, secrets, types, agencies apart. Every job has to have succeeded."""
    reason = next((a.split('=', 1)[1].strip() for a in sys.argv[1:] if a.startswith('--without-checks=')), '')
    repo = re.search(r'github\.com[:/](.+?)(?:\.git)?$', git('remote', 'get-url', 'origin') or ''); jobs = []
    try:
        ask = lambda path: json.loads(curl(f'https://api.github.com/repos/{repo[1]}/actions/{path}', {'Accept': 'application/vnd.github+json'})[1])
        runs = ask(f'workflows/checks.yml/runs?head_sha={commit}&per_page=1')['workflow_runs']; jobs = ask(f'runs/{runs[0]["id"]}/jobs?per_page=50')['jobs'] if runs else []
    except (OSError, ValueError, TypeError, KeyError) as e: print('the checks on GitHub could not be read:', type(e).__name__)
    open_ = [f'{j["name"]} ({j["conclusion"] or "still running"})' for j in jobs if j['conclusion'] != 'success']
    if jobs and not open_: print(f'checks: all {len(jobs)} succeeded'); return
    what = '; '.join(open_) if jobs else 'no checks ran for this commit'
    if reason: print(f'checks: {what}. Released all the same: {reason}'); report(True, f'without checks ({reason}): {what}'); return
    stop(f'checks: {what}. Correct it, or add --without-checks="reason"')


def undoes_keys(now, then):
    """The running version brings a script that writes everything the way an earlier one reads it. It is needed when the earlier version has none, or another one: then something was encrypted or locked since."""
    mine, theirs = (git('rev-parse', '--verify', '-q', f'{c}:api/src/scripts/go-back.ts', ok=True) for c in (now, then))
    return bool(mine and mine != theirs)


def tried(commit):
    """Written before anything starts: the timer starts each version once, whoever began it."""
    global QUIET
    QUIET = False; report(True, f'trying {commit}')


def newest():
    """What the timer does. A part whose folder did not change is not built again."""
    if git('fetch', '-q', 'origin', 'main', ok=True) is None: return
    to = git('rev-parse', 'origin/main')
    if any(re.match(rf'(trying|released) {to}\b', x['what']) for x in entries()): return
    runs = {a: running(a) for a in ('COOLIFY_API_APP_UUID', 'COOLIFY_WEB_APP_UUID')}
    parts = [a for a, folder in (('COOLIFY_API_APP_UUID', 'api'), ('COOLIFY_WEB_APP_UUID', 'web')) if git('diff', '--quiet', runs[a], to, '--', folder, ok=True) is None]
    if not parts: return
    if DRY: print('would start', ' and '.join('server' if 'API' in a else 'pages' for a in parts), 'of', to[:9]); return
    tried(to); settings(to)
    for a in parts: deploy(a, to)
    report(True, f'released {to} before it {runs["COOLIFY_API_APP_UUID"]}'); look(); tidy()


def automatic(on):
    """Puts this script, its settings (readable by root only) and a timer on the server, or stops the timer."""
    if not on:
        code, _, err = host('systemctl disable --now supportsync-newest.timer'); print('automatic releases are off' if not code else 'not switched off: ' + err[:200]); sys.exit(code)
    keys = ('COOLIFY_URL', 'COOLIFY_API_TOKEN', 'COOLIFY_API_APP_UUID', 'COOLIFY_WEB_APP_UUID', 'COOLIFY_DB_UUID', 'API_ADDRESS', 'WEB_ADDRESS')
    kept = '\n'.join(f'{k}={need(k)}' for k in keys) + '\nCOOLIFY_SSH=here\n'; repo = re.sub(r'^git@github\.com:', 'https://github.com/', git('remote', 'get-url', 'origin'))
    put = lambda text, file: f"base64 -d > {file} <<'E'\n{base64.b64encode(text.encode()).decode()}\nE\n"
    unit = lambda name: open(os.path.join(ROOT, 'server/newest', name)).read()
    script = f"""umask 077; mkdir -p /etc/supportsync /opt/supportsync; command -v git python3 curl >/dev/null
[ -d /opt/supportsync/newest/.git ] || git clone -q {shlex.quote(repo)} /opt/supportsync/newest
{put(open(os.path.abspath(__file__)).read(), '/opt/supportsync/newest/release.py')}{put(kept, '/etc/supportsync/newest.env')}{put(unit('supportsync-newest.service'), '/etc/systemd/system/supportsync-newest.service')}{put(unit('supportsync-newest.timer'), '/etc/systemd/system/supportsync-newest.timer')}chmod 644 /etc/systemd/system/supportsync-newest.*
systemctl daemon-reload"""
    if DRY: print('would put on the server: this script, its settings and the timer, and start the timer'); return
    code, _, err = host(script + '\nsystemctl enable --now supportsync-newest.timer')
    if code: print('STOPPED:', err[-300:]); sys.exit(1)
    print('automatic releases are on. Every push to main goes online by itself, beginning with what is on main now.')


def commit_of(name):
    git('fetch', '-q', 'origin', 'main'); full = git('rev-parse', '--verify', '-q', name + '^{commit}', ok=True)
    if not full: stop('there is no commit ' + name)
    if git('merge-base', '--is-ancestor', full, 'origin/main', ok=True) is None: stop('that commit is not on main')
    return full


def main():
    what = args[0] if args else ''
    if what not in ('release', 'back', 'show', 'automatic', 'newest'): print(__doc__); sys.exit(2)
    if what == 'newest': return newest()
    if what == 'automatic':
        if args[1:] not in (['on'], ['off']): print(__doc__); sys.exit(2)
        return automatic(args[1] == 'on')
    server, pages = running('COOLIFY_API_APP_UUID'), running('COOLIFY_WEB_APP_UUID'); before = previous(server)
    print(f'runs now: server {server[:9]}, pages {pages[:9]}; before the last release: {(before or "not written down")[:9 if before else None]}')
    if what == 'show':
        if before: print('a way back', 'stops the server for a few minutes and takes the agencies\' keys back' if undoes_keys(server, before) else 'needs no stop')
        return
    if what == 'release':
        to = commit_of(args[1] if len(args) > 1 else 'origin/main')
        if git('merge-base', '--is-ancestor', server, to, ok=True) is None: stop('that version is older than the one that runs. Use "back".')
        checked(to)
        if DRY: print(f'would: back up, send the settings (health checks, 40 seconds to finish, web server), start server and pages of {to[:9]}, look from outside'); return
        backup()
        tried(to); settings(to)
        deploy('COOLIFY_API_APP_UUID', to); deploy('COOLIFY_WEB_APP_UUID', to); report(True, f'released {to} before it {server}'); look(); '--keep-images' in sys.argv or tidy(); return
    to = commit_of(args[1]) if len(args) > 1 else before
    if not to: stop('the version before is not written down. Name it: back <commit>')
    keys = undoes_keys(server, to)
    if DRY: print(f'would: back up,{" stop the server, take the keys back," if keys else ""} start server and pages of {to[:9]}, look from outside'); return
    backup()
    if keys:
        # The running version undoes its encryption, with the server's own settings, which are passed from one container to the other and written nowhere.
        code, out, err = host(f'''c=$(docker ps -q --filter "name=^{need('COOLIFY_API_APP_UUID')}-" | head -1); [ -n "$c" ]; i=$(docker inspect "$c" --format '{{{{.Config.Image}}}}'); n=$(docker inspect "$c" --format '{{{{range $k, $v := .NetworkSettings.Networks}}}}{{{{$k}}}} {{{{end}}}}' | cut -d' ' -f1)
docker stop -t 45 "$c" >/dev/null
docker run --rm --network "$n" --volumes-from "$c" --env-file <(docker inspect "$c" --format '{{{{range .Config.Env}}}}{{{{println .}}}}{{{{end}}}}') --entrypoint node "$i" dist/scripts/go-back.js --server-is-stopped || {{ docker start "$c" >/dev/null; echo "started again"; exit 1; }}''')
        print(out)
        if code: stop('the keys could not be taken back; the server was started again as it was. ' + err[-200:])
    settings(to)
    deploy('COOLIFY_API_APP_UUID', to); deploy('COOLIFY_WEB_APP_UUID', to); report(True, f'went back to {to} from {server}'); look()


if __name__ == '__main__': main()
