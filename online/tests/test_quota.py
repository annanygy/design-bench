"""Offline coverage of account pinning, warning thresholds and redaction."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from online import quota


class Quota(unittest.TestCase):
    def test_thresholds(self):
        for count, expected in [(None, '未知'), (False, '未知'), (-1, '未知'), (0, '正常'),
                                (699, '正常'), (700, '预警'), (899, '预警'), (900, '紧急'),
                                (999, '紧急'), (1000, '达到参考上限'), (1001, '达到参考上限')]:
            self.assertEqual(quota.level(count, 1000), expected)

    @patch.object(Path, 'read_text', return_value=sha256(b'target').hexdigest())
    @patch.object(quota, 'project_token', return_value='test')
    @patch.object(quota, 'api')
    def test_current_account_only(self, api, *_):
        stats = {
            'workersInvocationsAdaptive': [{'sum': {'requests': 92500}}],
            'd1AnalyticsAdaptiveGroups': [{'sum': {'rowsRead': 3, 'rowsWritten': 0}}],
            'kvOperationsAdaptiveGroups': [
                {'dimensions': {'actionType': 'read'}, 'sum': {'requests': 7}},
                {'dimensions': {'actionType': 'write'}, 'sum': {'requests': 8}},
            ],
        }
        api.side_effect = [{'result': [{'id': 'other'}, {'id': 'target'}]},
                           {'data': {'viewer': {'accounts': [stats]}}}]
        counts = quota.usage('2026-12-15')
        self.assertEqual(api.call_args.args[2]['variables'], {'id': 'target', 'day': '2026-12-15'})
        self.assertEqual(counts, {'requests': 92500, 'rowsRead': 3, 'rowsWritten': 0, 'read': 7, 'write': 8})
        with patch.object(quota, 'usage', return_value=counts), redirect_stdout(StringIO()) as out:
            self.assertEqual(quota.check(), 0)
        self.assertIn('92.5%  紧急', out.getvalue())
        self.assertIn('KV 删除  未知', out.getvalue())

    @patch.object(Path, 'read_text', return_value=sha256(b'target').hexdigest())
    @patch.object(quota, 'project_token', return_value='test')
    @patch.object(quota, 'api', return_value={'result': [{'id': 'other'}]})
    def test_wrong_account_fails_before_query(self, api, *_):
        with self.assertRaises(ValueError):
            quota.usage('2026-12-15')
        api.assert_called_once_with('test', 'accounts')

    def test_unavailable_does_not_expose_error_or_display_zero(self):
        for exc in (OSError('private diagnostic'), subprocess.TimeoutExpired('private diagnostic', 30)):
            with patch.object(quota, 'usage', side_effect=exc), redirect_stdout(StringIO()) as out:
                self.assertEqual(quota.check(), 1)
            self.assertNotIn('private diagnostic', out.getvalue())
            self.assertIn('Workers 调用  未知', out.getvalue())
            self.assertNotIn('正常', out.getvalue())

    @patch.object(quota.time, 'sleep', side_effect=KeyboardInterrupt)
    @patch.object(quota, 'check', return_value=1)
    def test_watch_retries_without_busy_loop(self, check, sleep):
        with patch.object(sys, 'argv', ['quota.py', '--watch']), redirect_stdout(StringIO()):
            with self.assertRaises(KeyboardInterrupt):
                quota.main()
        check.assert_called_once()
        sleep.assert_called_once_with(300)
