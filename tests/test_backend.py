"""Local HTTP contract tests. Each test starts with a separate temporary round."""

from concurrent.futures import ThreadPoolExecutor
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest

from backend.server import make_server
from backend.store import Store

A, B, C, D = (v * 12 for v in "abcd")
VALID = {'id': A, 'score': 0, 'parts': None, 'memo': '', 'device': 'desktop', 'mode': 'direct'}


class ServerTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.manifest = root / 'round.json'
        self.manifest.write_text(json.dumps([
            dict(id=key, chapters=['home', 'shop'], name='secret-' + key,
                 parts=[3, 4, 3, 5], score=15, memo='private', baseline=key == A)
            for key in (A, B, C, D)
        ]), encoding='utf-8')
        self.store = Store(root / 'temp.db', self.manifest)
        web = root / 'web'
        exhibit = web / 'exhibits' / A
        exhibit.mkdir(parents=True)
        (exhibit / 'preview.html').write_text('<p>preview</p>')
        (exhibit / 'sample.mp3').write_bytes(b'1234567890')
        (web / 'index.html').write_text('Home')
        (web / 'leak.json').symlink_to(self.manifest)
        (web / 'private.json').write_text('never serve this')
        (web / 'personal.js').symlink_to(self.manifest)
        (web / 'app.js').hardlink_to(self.manifest)
        (exhibit / 'run.json').write_text('not part of an exhibit')
        self.server = make_server(self.store, 0, web)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.server.shutdown)

    def fetch(self, path='/api/state', cookie='', body=None, headers=None, status=200):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=8)
        request = {}
        if cookie:
            request['Cookie'] = cookie
        if body is not None:
            request.update({'X-DesignBench': '1', 'Content-Type': 'application/json'})
            if not isinstance(body, bytes):
                body = json.dumps(body).encode()
        request.update(headers or {})
        try:
            conn.request('GET' if body is None else 'POST', path, body=body, headers=request)
            res = conn.getresponse()
            data = res.read()
            self.assertEqual(res.status, status, (path, data[:200]))
            if 'application/json' in res.getheader('Content-Type'):
                data = json.loads(data)
                if status >= 400:
                    self.assertIsInstance(data['error'], str)
            return data, res.headers
        finally:
            conn.close()

    def new(self):
        state, headers = self.fetch()
        cookie = headers['Set-Cookie']
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Strict', cookie)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertNotIn('Access-Control-Allow-Origin', headers)
        self.assertNotIn(cookie.split(';')[0].split('=')[1], json.dumps(state))
        return state, cookie.split(';')[0]

    def test_anonymous_state_and_review_upsert(self):
        state, cookie = self.new()
        self.assertEqual(state, self.fetch(cookie=cookie)[0])
        self.assertIsNone(state['results'])
        self.assertNotIn('secret-', json.dumps(state))
        self.assertEqual({x['id'] for x in state['entries']}, {A, B, C, D})
        self.assertTrue(all(set(x) == {'id', 'chapters'} for x in state['entries']))
        self.assertEqual(self.fetch('/api/rating', cookie, VALID)[0]['ratings'][A]['score'], 0)
        split = dict(VALID, score=20, parts=[5] * 4, mode='split',
                     device='mobile', memo='🌍' * 500)
        update, _ = self.fetch('/api/rating', cookie, split)
        self.assertEqual(update['ratings'][A], {k: v for k, v in split.items() if k != 'id'})
        self.assertEqual(update['pair'], state['pair'])
        other, _ = self.new()
        self.assertNotEqual(other['draftKey'], state['draftKey'])
        self.assertEqual(other['ratings'], {})
        self.assertEqual(self.store.manage('stats')['deepCount'], 1)

    def test_rating_validation(self):
        _, cookie = self.new()
        for change in ({'id': 'unknown'}, {'id': []}, {'score': True}, {'score': -1},
                       {'score': 3.0}, {'score': 21}, {'mode': 'fake'}, {'x': 'test'},
                       {'memo': 'x' * 501}, {'memo': None}, {'memo': '\0'}, {'memo': '\ud800'},
                       {'device': 'x'}, {'parts': [0] * 4}, {'mode': 'split'},
                       {'mode': 'split', 'parts': [0, 0, 0, 1]},
                       {'mode': 'split', 'parts': [False, 0, 0, 0]},
                       {'mode': 'split', 'parts': [6, 1, 1, 1], 'score': 9}):
            with self.subTest(change=change):
                self.fetch('/api/rating', cookie, {**VALID, **change}, status=400)
        for body in (b'null', b'[]', b'{', b'{\xff}', b'[' * 1500):
            self.fetch('/api/rating', cookie, body, status=400)
        self.fetch('/api/rating', cookie, b'X' * 17000, status=413)
        self.assertFalse(self.fetch(cookie=cookie)[0]['ratings'])

    def test_demo_database_does_not_replace_main_cookie(self):
        other = Store(self.store.path.with_name("demo.db"), self.manifest)
        with make_server(other, 0) as test, make_server(self.store, 0) as restarted:
            self.assertNotEqual(self.server.cookie_name, test.cookie_name)
            self.assertEqual(self.server.cookie_name, restarted.cookie_name)

    def test_origin_and_cookie_checks(self):
        _, cookie = self.new()
        self.fetch('/api/rating', body=VALID, status=401)
        self.fetch('/api/rating', self.server.cookie_name + '=' + '0' * 64, VALID, status=401)
        self.fetch('/api/rating', cookie, VALID, {'Content-Type': 'text/plain'}, 415)
        for headers in ({'Origin': 'null'}, {'Origin': 'https://example.com'},
                        {'Sec-Fetch-Site': 'cross-site'}, {'X-DesignBench': ''},
                        {'Host': 'untrusted.local'}):
            self.fetch('/api/rating', cookie, VALID, headers, 403)
        self.fetch('/api/state', cookie, headers={'Origin': 'null'}, status=403)
        self.fetch('/api/reveal', cookie, {}, status=404)
        self.assertFalse(self.fetch(cookie=cookie)[0]['ratings'])

    def test_quick_all_pairs_once(self):
        state, cookie = self.new()
        visited = set()
        wins = []
        history = []
        for choice in ('left', 'right', 'both', 'tie', 'skip', 'skip'):
            pair = state['pair']
            visited.add(frozenset(pair))
            body = dict(pair=pair, choice=choice)
            if choice in ('left', 'right'):
                wins.append(pair[int(choice == 'right')])
            a, b = sorted(pair)
            history.append(dict(a=a, b=b, outcome=wins[-1] if choice in ('left','right') else choice))
            self.fetch('/api/quick', cookie, dict(body, pair=pair[::-1]), status=409)
            self.fetch('/api/quick', cookie, dict(body, choice='invalid'), status=400)
            state, _ = self.fetch('/api/quick', cookie, body)
            self.assertEqual(state['quickHistory'], history)
            self.assertIsNone(state['quickAgreement'])
            self.fetch('/api/quick', cookie, body, status=409)
        self.assertEqual(len(visited), 6)
        self.assertIsNone(state['pair'])
        self.assertEqual((state['quickCount'], state['skipped']), (4, 2))
        self.assertEqual(state['ratings'], {})
        self.assertEqual(self.new()[0]['quickHistory'], [])
        self.assertEqual(self.fetch(cookie=cookie)[0]['quickHistory'], history)
        self.assertNotIn('secret-', json.dumps(state))
        results = self.store.manage('stats')['results']
        for key, result in results.items():
            self.assertEqual(result['quickVoters'], 1)
            self.assertEqual(result['wins'], wins.count(key))
            self.assertEqual(result['count'], 0)
        self.assertEqual([sum(x[k] for x in results.values()) for k in
                          ('wins', 'losses', 'ties', 'both')], [2, 2, 4, 2])

    def test_personal_history_and_peer_agreement(self):
        # Each session gets its own randomized sequence and independent left/right sides.
        for n in range(7):
            state, cookie = self.new()
            if n == 0:
                owner = cookie
            while state['pair']:
                pair = state['pair']
                a,b = sorted(pair)
                outcome = {
                    (A,B): A,                         # agrees
                    (A,C): A if n==0 else C,          # disagrees
                    (A,D): A if n<=3 else D,          # peer tie
                    (B,C): B if n<=4 else 'both',     # only four decisive peers
                    (B,D): 'tie' if n==0 else D,      # owner tie
                    (C,D): 'skip' if n==0 else D,     # owner skipped
                }[a,b]
                choice = ('left','right')[pair.index(outcome)] if outcome in pair else outcome
                state, _ = self.fetch('/api/quick', cookie, dict(pair=pair, choice=choice))
        before, _ = self.fetch(cookie=owner)
        self.assertIsNone(before['quickAgreement'])
        self.store.manage('close')
        closed, _ = self.fetch(cookie=owner)
        self.assertIsNone(closed['quickAgreement'])
        self.assertEqual(closed['quickHistory'], before['quickHistory'])
        self.store.manage('reveal')
        after, _ = self.fetch(cookie=owner)
        self.assertEqual(after['quickAgreement'], dict(agreed=1, compared=2))
        self.assertEqual(after['quickHistory'], before['quickHistory'])
        self.assertEqual(after['ratings'], {})
        self.assertEqual(self.new()[0]['quickAgreement'], dict(agreed=0,compared=0))

    def test_same_pair_concurrent_requests(self):
        state, cookie = self.new()
        match = dict(pair=state['pair'], choice='both')
        def post(_):
            conn = http.client.HTTPConnection(*self.server.server_address, timeout=5)
            try:
                conn.request('POST', '/api/quick', json.dumps(match),
                             {'Cookie': cookie, 'X-DesignBench': '1', 'Content-Type': 'application/json'})
                response = conn.getresponse()
                response.read()
                return response.status
            finally:
                conn.close()
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(post, range(4))), [200, 409, 409, 409])
        self.assertEqual(self.fetch(cookie=cookie)[0]['quickCount'], 1)

    def test_low_counts_never_publish_individual_votes(self):
        state, cookie = self.new()
        first, second = state['pair']
        self.fetch('/api/rating', cookie, dict(VALID, score=17))
        self.fetch('/api/quick', cookie, dict(pair=state['pair'], choice='left'))
        self.store.manage('close')
        internal = self.store.manage('reveal')['results']
        self.assertEqual(internal[A]['mean'], 17)
        self.assertEqual(internal[first]['wins'], 1)
        public = self.fetch(cookie=cookie)[0]['results']
        self.assertEqual(public[A]['count'], 1)
        self.assertEqual(public[first]['quickVoters'], 1)
        for field in ('low', 'high', 'mean'):
            self.assertIsNone(public[A][field])
        for item in (first, second):
            for field in ('wins', 'losses', 'ties', 'both'):
                self.assertIsNone(public[item][field])

    def test_closing_reveal_and_restart(self):
        for n in range(5):
            _, cookie = self.new()
            state, _ = self.fetch('/api/rating', cookie, dict(VALID, score=n, memo=f'own-{n}'))
        manager = Store(self.store.path, self.manifest)
        self.assertEqual(manager.manage('stats')['deepVoters'], 5)
        with self.assertRaises(ValueError):
            manager.manage('reveal')
        manager.manage('close')
        closed, _ = self.fetch(cookie=cookie)
        self.assertEqual(closed['phase'], 'closed')
        self.assertIsNone(closed['results'])
        self.assertIsNone(closed['pair'])
        self.fetch('/api/quick', cookie, dict(pair=state['pair'], choice='left'), status=409)
        self.fetch('/api/rating', cookie, VALID, status=409)
        manager.manage('reveal')
        revealed, _ = self.fetch(cookie=cookie)
        self.assertEqual(revealed['phase'], 'revealed')
        self.assertEqual(revealed['threshold'], 5)
        self.assertNotIn('own-', json.dumps(revealed['results']))
        self.assertEqual(revealed['results'][A]['name'], 'secret-' + A)
        self.assertEqual([revealed['results'][A][k] for k in
                          ('count', 'mean', 'low', 'high')], [5, 2, 0, 4])
        self.assertIsNone(revealed['results'][B]['mean'])
        self.fetch('/api/rating', cookie, VALID, status=409)
        self.manifest.write_text(self.manifest.read_text().replace('secret-', 'changed-'))
        with self.assertRaises(ValueError):
            Store(self.store.path, self.manifest)

    def test_static_confinement_and_ranges(self):
        self.assertEqual(self.fetch('/')[0], b'Home')
        for path in ('/../round.json', '/%2e%2e/round.json', '/leak.json', '/%00',
                     '/private/round.json', '/.git/config', '/exhibits/', '/backend/server.py',
                     '/private.json', '/personal.js', '/app.js', '/exhibits/' + A + '/run.json'):
            self.fetch(path, status=404)
        path = '/exhibits/' + A
        _, headers = self.fetch(path + '/preview.html')
        policy = headers['Content-Security-Policy']
        self.assertIn('sandbox allow-scripts;', policy)
        self.assertIn("default-src 'none'", policy)
        self.assertNotIn('allow-same-origin', policy)
        self.assertEqual(headers['Access-Control-Allow-Origin'], '*')
        for requested, expected in [('1-2', b'23'), ('-3', b'890'), ('8-', b'90')]:
            data, _ = self.fetch(path + '/sample.mp3', headers={'Range': 'bytes=' + requested}, status=206)
            self.assertEqual(data, expected)
        self.fetch(path + '/sample.mp3', headers={'Range': 'bytes=12-'}, status=416)


if __name__ == '__main__':
    unittest.main()
