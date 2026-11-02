import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location('export_legacy', Path(__file__).parents[2] / 'scripts/export-legacy.py')
exporter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exporter)


class ExporterTests(unittest.TestCase):
    def test_screen_urls_resolve_to_origin(self):
        for suffix in ('', '/', '/stock', '/history?category=main#section', '/api/stock'):
            self.assertEqual(exporter.api_origin('https://original.example' + suffix), 'https://original.example')

    def test_rejects_invalid_origins(self):
        for url in ('http://original.example', 'original.example', 'https://user:password@original.example', 'https://original.example:bad'):
            with self.assertRaises(SystemExit):
                exporter.api_origin(url)

    def test_copied_storage_value_or_bearer_header(self):
        self.assertEqual(exporter.session_token(' "opaque-token" '), 'opaque-token')
        self.assertEqual(exporter.session_token('Bearer opaque-token'), 'opaque-token')
        for value in ('', 'token with spaces', '"incomplete'):
            with self.assertRaises(SystemExit):
                exporter.session_token(value)

    def test_requests_correct_api_path_and_auth_header(self):
        with patch.object(exporter.urllib.request, 'urlopen', return_value=io.BytesIO(b'[]')) as fetch:
            self.assertEqual(exporter.read_api(exporter.api_origin('https://original.example/stock'), 'private-token', '/stock'), [])
            request = fetch.call_args.args[0]
            self.assertEqual(request.full_url, 'https://original.example/api/stock')
            self.assertEqual(request.get_header('Authorization'), 'Bearer private-token')

    def test_denials_are_actionable_and_do_not_expose_token(self):
        for status, content_type, expected in ((401, 'application/json', 'Sign in again'), (403, 'application/json', 'owner account'), (403, 'text/html', 'hosting/access restriction')):
            error = HTTPError('https://original.example/api/stock', status, 'Denied', {'Content-Type': content_type}, io.BytesIO(b''))
            with patch.object(exporter.urllib.request, 'urlopen', side_effect=error):
                with self.assertRaises(SystemExit) as caught:
                    exporter.read_api('https://original.example', 'private-token', '/stock')
                self.assertIn(expected, str(caught.exception))
                self.assertNotIn('private-token', str(caught.exception))


if __name__ == '__main__':
    unittest.main()
