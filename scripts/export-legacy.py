"""Read-only export from the original MongoDB. Run inside the old backend environment.

Uses MONGO_URL/DB_NAME from environment or backend/.env. Does not export passwords
or sessions. Keeps a complete stock/history JSON backup outside source control.
"""
import argparse
import hashlib
import json
import os
import getpass
import urllib.request
import urllib.error
from urllib.parse import urlsplit
from datetime import date, datetime, timezone
from pathlib import Path


def api_origin(value):
    """Accept either the app origin or a copied screen URL such as /stock."""
    try:
        parsed = urlsplit(value.strip())
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError()
        _ = parsed.port  # Validate a supplied port too.
    except ValueError:
        raise SystemExit('Enter the original app HTTPS URL, without a username or password in the URL.')
    return f'https://{parsed.netloc}'


def session_token(value):
    value = value.strip()
    if value.startswith('"'):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            raise SystemExit('The copied token has incomplete quotation marks. Copy the full auth_token value.')
    if not isinstance(value, str):
        raise SystemExit('Copy the auth_token value, not a storage object or session ID.')
    if value.lower().startswith('bearer '):
        value = value[7:].strip()
    if not value or any(c.isspace() for c in value):
        raise SystemExit('Paste the auth_token value from the original app, without spaces or line breaks.')
    return value


def read_api(base, token, route):
    request = urllib.request.Request(base + '/api' + route, headers={
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/json',
        'User-Agent': 'MillStock-Data-Export/1.0',
    })
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        is_json = 'json' in (error.headers.get('Content-Type', '') if error.headers else '').lower()
        if error.code == 401:
            explanation = ('The original app did not accept this session token. Sign in again as owner, '
                           'then copy auth_token from Local Storage for that exact app origin. '
                           'Do not use session_id or a token from the new Supabase app.')
        elif error.code == 403 and is_json:
            explanation = ('The original API denied access. Confirm that this is the owner account '
                           'and that it has stock, history and people access.')
        elif error.code == 403:
            explanation = ('The preview host returned a non-JSON Forbidden response. This may be a '
                           'hosting/access restriction rather than a stock API permission error. '
                           'Check that the original app is accessible in your browser. If it works '
                           'there but this command still fails, report this status and route; do not share the token.')
        elif error.code == 404:
            explanation = ('The API route was not found. Use the original running app address. '
                           'This exporter automatically removes page paths such as /stock.')
        else:
            explanation = 'The original app returned an error. Check that it is running, then try again.'
        raise SystemExit(f'Export stopped: HTTP {error.code} on /api{route}.\n{explanation}') from None
    except urllib.error.URLError:
        raise SystemExit('Could not connect to the original app. Check its address and your internet connection.') from None
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise SystemExit(f'Export stopped: /api{route} did not return JSON. '
                         'The host may be serving a login or preview access page instead of the API.') from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', default='migration-data/millstock-export.json')
    parser.add_argument('--env-file', default='backend/.env')
    parser.add_argument('--api-url', help='Alternative: original public app URL, using an owner session token (prompted, hidden).')
    args = parser.parse_args()
    settings = dict(os.environ)
    env_file = Path(args.env_file)
    if env_file.exists():
        for raw in env_file.read_text(encoding='utf-8-sig').splitlines():
            if '=' in raw and not raw.lstrip().startswith('#'):
                key, value = raw.split('=', 1)
                settings.setdefault(key.strip(), value.strip().strip('\"\''))
    destination = Path(args.output).resolve()
    if destination.exists():
        raise SystemExit(f'Refusing to overwrite an existing backup: {destination}')
    if args.api_url:
        base = api_origin(args.api_url)
        print(f'Exporting from {base}/api (screen paths are ignored).')
        token = session_token(getpass.getpass('Original owner auth_token (hidden): '))
        def read(route):
            return read_api(base, token, route)
        # Detect the old endpoint caps instead of silently losing records.
        items = read('/stock')
        stock_summary = read('/stock/summary')
        if len(items) != sum(stock_summary['counts'].values()):
            raise SystemExit('Stock API returned an incomplete list. Use the direct MongoDB export instead.')
        transactions = read('/transactions?limit=1000000')
        txn_summary = read('/transactions/summary')
        if len(transactions) != txn_summary['all']['count']:
            raise SystemExit('History API returned an incomplete list. Use the direct MongoDB export instead.')
        users = read('/admin/users')
    else:
        from pymongo import MongoClient
        if not settings.get('MONGO_URL') or not settings.get('DB_NAME'):
            raise SystemExit('Set MONGO_URL and DB_NAME, or point --env-file at the original backend .env.')
        with MongoClient(settings['MONGO_URL'], serverSelectionTimeoutMS=15000) as client:
            db = client[settings['DB_NAME']]
            # A consistent cutover still requires stopping writes in the original app first.
            items = list(db.stock_items.find({}, {'_id': 0}))
            transactions = list(db.transactions.find({}, {'_id': 0}))
            users = list(db.users.find({}, {'_id': 0, 'password_hash': 0}))
    def encode(value):
        if isinstance(value, datetime):
            if value.tzinfo is None:
                value = value.replace(tzinfo=timezone.utc)
            return value.isoformat()
        if isinstance(value, date):
            return value.isoformat()
        raise TypeError(f'Unsupported value: {type(value).__name__}')
    totals = {category: round(sum(float(i['weight_mt']) for i in items if i['category'] == category), 3)
              for category in ('main', 'end_cutting', 'under_over')}
    bundle = {'format': 'millstock-mongo-v1', 'exported_at': datetime.now(timezone.utc).isoformat(),
              'stock_items': items, 'transactions': transactions, 'users_reference_only': users,
              'counts': {'stock_items': len(items), 'transactions': len(transactions)}, 'totals': totals}
    data = json.dumps(bundle, default=encode, ensure_ascii=False, allow_nan=False, indent=2).encode('utf-8')
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(data)
    digest = hashlib.sha256(data).hexdigest()
    destination.with_suffix(destination.suffix + '.sha256').write_text(digest + '\n', encoding='utf-8')
    print(json.dumps({'file': str(destination), 'sha256': digest, 'counts': bundle['counts'], 'totals': totals}, indent=2))


if __name__ == '__main__':
    main()
