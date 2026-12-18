"""Offline safeguards for the free, invite-only trial."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from online import staging


class Staging(unittest.TestCase):
    def test_only_scoring_worker_owns_storage(self):
        args = ('sample', '12345678-1234-4234-8234-123456789abc', 'example-site-key')
        main, gateway = staging.configs(*args, 'b'*32)
        self.assertEqual(main['kv_namespaces'], [{'binding':'FILES', 'id':'b'*32}])
        self.assertEqual(main['d1_databases'][0]['database_id'], args[1])
        self.assertEqual(main['vars']['ACCESS_MODE'], 'invite')
        self.assertNotIn('LINK_EVENT_ID', main['vars'])
        linked, proxy = staging.configs(*args, 'b'*32, link_event='a'*20)
        self.assertEqual(linked['vars'], {**main['vars'], 'LINK_EVENT_ID':'a'*20})
        self.assertEqual(proxy, gateway)
        for invalid in ['', '*', 'a'*21, 'z'*20]:
            with self.assertRaises(ValueError):
                staging.configs(*args, 'b'*32, link_event=invalid)
        self.assertNotEqual(main['name'], gateway['name'])
        self.assertEqual(main['vars']['DISPLAY_GATEWAY'], '1')
        self.assertEqual([r['name'] for r in gateway['ratelimits']], ['EXHIBIT_RATE'])
        self.assertEqual({r['name'] for r in main['ratelimits']},
                         {'LOGIN_RATE','INVITE_RATE','BROWSE_RATE','VOTE_RATE',
                          'VERIFIED_RATE','SESSION_RATE','EDIT_RATE'})
        limits = main['ratelimits'] + gateway['ratelimits']
        self.assertEqual(len({r['namespace_id'] for r in limits}),len(limits))
        first, *assets = main['assets']['run_worker_first']
        self.assertEqual(first,'/*')
        self.assertIn('!/app.js',assets)
        for pattern in assets:
            self.assertRegex(pattern, r'^!/(admin/)?[a-z.-]+\.(js|css|svg)$')
        self.assertEqual(gateway['services'], [{'binding':'REVIEWS', 'service':main['name']}])
        self.assertEqual(gateway['vars'], {'DISPLAY_ORIGIN':main['vars']['DISPLAY_ORIGIN']})
        for config, origin in [(main,'VOTE_ORIGIN'), (gateway,'DISPLAY_ORIGIN')]:
            self.assertTrue(config['workers_dev'])
            self.assertFalse(config['preview_urls'])
            self.assertEqual(main['vars'][origin], f"https://{config['name']}.sample.workers.dev")
            self.assertTrue({'r2_buckets','routes'}.isdisjoint(config))
        self.assertTrue({'d1_databases','kv_namespaces','assets','triggers'}.isdisjoint(gateway))
        for invalid in ['', 'a'*31, 'z'*32, 'a'*33]:
            with self.assertRaises(ValueError):
                staging.configs(*args, invalid)

    def test_project_permissions(self):
        self.assertEqual(set(staging.SCOPES), {'account:read','user:read','workers_kv:write',
                                              'workers_scripts:write','d1:write','challenge-widgets.write'})
        with TemporaryDirectory() as home:
            env = staging.environment(Path(home).resolve())
            self.assertEqual(env['CLOUDFLARE_AUTH_USE_KEYRING'], 'false')
            self.assertNotIn('CLOUDFLARE_API_TOKEN', env)
            self.assertEqual(env['HOME'], env['XDG_CONFIG_HOME'])
