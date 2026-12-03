#!/usr/bin/env python3
"""Creates the STORE-6 products in App Store Connect (run by the Codemagic
workflow `asc-products`, with the "Pocket Coach ASC key" integration).

  com.pocketcoach.app.pass.meet              Non-Renewing Subscription  €19
  com.pocketcoach.app.pass.prep              Non-Renewing Subscription  €39
  com.pocketcoach.app.lifetime               Non-Consumable             €199
  com.pocketcoach.app.coach.founding.monthly Auto-Renewable (Pocket Coach group,
                                             same level as Coach monthly) €16/month

DRY_RUN=1 (the default) only reads: it prints what exists, what it would
create and which price points it would use. DRY_RUN=0 creates what's
missing. A product that already exists is never changed. Product IDs can't
be reused once created, so always look at a dry run first.

Prices: base territory BASE_TERRITORY (default NLD, EUR). Apple sets the
other territories from the base price (one-time products) or from Apple's
equalized price points (the subscription). The closest price point to the
target is used when there is no exact one.

Review screenshots can't be uploaded here: add one per product in App Store
Connect before submitting.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import jwt  # PyJWT

API = 'https://api.appstoreconnect.apple.com'
BUNDLE_ID = os.environ.get('BUNDLE_ID', 'org.pocketcoachcoms.app')
GROUP_NAME = os.environ.get('SUBSCRIPTION_GROUP', 'Pocket Coach')
BASE = os.environ.get('BASE_TERRITORY', 'NLD')
DRY_RUN = os.environ.get('DRY_RUN', '1') != '0'

ONE_TIME = [
    {
        'productId': 'com.pocketcoach.app.pass.meet', 'type': 'NON_RENEWING_SUBSCRIPTION', 'price': 19.0,
        'name': 'Meet Pass', 'description': 'Pro for 8 weeks. Does not renew.',
        'reviewNote': 'One-time purchase. Unlocks Pro for 8 weeks from purchase (or from the end of the '
                      'user\'s current pass). Does not renew. Granted by our server, which computes the end date.',
    },
    {
        'productId': 'com.pocketcoach.app.pass.prep', 'type': 'NON_RENEWING_SUBSCRIPTION', 'price': 39.0,
        'name': 'Prep Pass', 'description': 'Pro for 16 weeks. Does not renew.',
        'reviewNote': 'One-time purchase. Unlocks Pro for 16 weeks from purchase (or from the end of the '
                      'user\'s current pass). Does not renew. Granted by our server, which computes the end date.',
    },
    {
        'productId': 'com.pocketcoach.app.lifetime', 'type': 'NON_CONSUMABLE', 'price': 199.0,
        'name': 'Founder Lifetime', 'description': 'Pro forever. Limited to 100.',
        'reviewNote': 'One-time purchase. Unlocks Pro permanently. Founder edition, limited to the first 100 '
                      'buyers; the app hides it once sold out. Restorable with Restore Purchases.',
    },
]
FOUNDING = {
    'productId': 'com.pocketcoach.app.coach.founding.monthly', 'price': 16.0, 'period': 'ONE_MONTH',
    'name': 'Founding Coach', 'description': 'Coach at the founding price. Limited to 50.',
    'reviewNote': 'Monthly auto-renewing Coach plan at a permanent founding price, limited to the first 50 '
                  'coaches. Same subscription group and level as Coach monthly; the app shows it in place of '
                  'Coach monthly until it sells out.',
    'sameLevelAs': 'com.pocketcoach.app.coach.monthly',
}


def pem(raw):
    """The .p8 key as PEM, whatever shape the environment gives it: literal
    \\n escapes, one line with no breaks, or the body alone. Never printed."""
    k = raw.strip().strip('"').strip("'").replace('\\n', '\n').replace('\r', '')
    body = k
    for marker in ('-----BEGIN PRIVATE KEY-----', '-----END PRIVATE KEY-----'):
        body = body.replace(marker, '')
    body = ''.join(body.split())
    lines = [body[i:i + 64] for i in range(0, len(body), 64)]
    return '-----BEGIN PRIVATE KEY-----\n' + '\n'.join(lines) + '\n-----END PRIVATE KEY-----\n'


def describe_key(raw):
    """Shape of the key, for a failure message (no key material)."""
    ref = raw.strip().split(':', 1)[0] + ':…' if raw.strip().startswith('@') else 'none'
    return (f'reference: {ref}, {len(raw)} chars, {raw.count(chr(10))} newlines, literal \\n: {raw.count(chr(92) + "n")}, '
            f'BEGIN marker: {"BEGIN" in raw}, EC marker: {"EC PRIVATE" in raw}')


def resolve(value, depth=0):
    """Codemagic CLI-style references: '@file:/path' and '@env:NAME' (also a
    bare file path). The reference itself is a path or a name, not a secret,
    so it may be shown in an error."""
    v = value.strip()
    if depth < 3 and v.startswith('@file:'):
        path = os.path.expanduser(v[len('@file:'):])
        if not os.path.isfile(path):
            raise SystemExit(f'App Store Connect key file not found: {path}')
        return resolve(open(path).read(), depth + 1)
    if depth < 3 and v.startswith('@env:'):
        name = v[len('@env:'):]
        if name not in os.environ:
            raise SystemExit(f'App Store Connect key points at unset variable {name}')
        return resolve(os.environ[name], depth + 1)
    if depth < 3 and '\n' not in v and len(v) < 300 and os.path.isfile(os.path.expanduser(v)):
        return resolve(open(os.path.expanduser(v)).read(), depth + 1)
    return value


def token():
    raw = resolve(os.environ['APP_STORE_CONNECT_PRIVATE_KEY'])
    key = raw if 'EC PRIVATE KEY' in raw else pem(raw)
    now = int(time.time())
    try:
        from cryptography.hazmat.primitives.serialization import load_pem_private_key
        load_pem_private_key(key.encode(), password=None)
    except Exception as e:
        raise SystemExit(f'Could not read the App Store Connect private key ({describe_key(raw)}): {type(e).__name__}')
    return jwt.encode(
        {'iss': resolve(os.environ['APP_STORE_CONNECT_ISSUER_ID']).strip(), 'iat': now, 'exp': now + 1000, 'aud': 'appstoreconnect-v1'},
        key, algorithm='ES256', headers={'kid': resolve(os.environ['APP_STORE_CONNECT_KEY_IDENTIFIER']).strip(), 'typ': 'JWT'},
    )


_tok = {'v': None, 'at': 0}


def call(method, path, body=None, params=None):
    if not _tok['v'] or time.time() - _tok['at'] > 600:
        _tok['v'], _tok['at'] = token(), time.time()
    url = path if path.startswith('http') else API + path
    if params:
        url += ('&' if '?' in url else '?') + urllib.parse.urlencode(params)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        'Authorization': 'Bearer ' + _tok['v'], 'Content-Type': 'application/json'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            text = e.read().decode('utf-8', 'replace')
            if e.code == 429 and attempt < 3:
                time.sleep(5 * (attempt + 1))
                continue
            raise SystemExit(f'{method} {path} → HTTP {e.code}\n{text[:2000]}')


def all_pages(path, params=None):
    out, url, p = [], path, dict(params or {}, limit=200)
    while url:
        page = call('GET', url, params=p)
        out += page.get('data', [])
        url, p = (page.get('links') or {}).get('next'), None
    return out


def closest(points, target):
    best = min(points, key=lambda pp: (abs(float(pp['attributes']['customerPrice']) - target),
                                       float(pp['attributes']['customerPrice'])))
    return best, float(best['attributes']['customerPrice'])


def say(msg):
    print(msg, flush=True)


def main():
    say(f'Mode: {"DRY RUN (nothing is created)" if DRY_RUN else "CREATE"}; base territory {BASE}')
    apps = call('GET', '/v1/apps', params={'filter[bundleId]': BUNDLE_ID})['data']
    if not apps:
        raise SystemExit(f'No app with bundle id {BUNDLE_ID}')
    app_id = apps[0]['id']
    say(f'App {apps[0]["attributes"]["name"]} ({app_id})')
    territories = [t['id'] for t in all_pages('/v1/territories')]

    # ── One-time products ──
    existing = {p['attributes']['productId']: p for p in all_pages(f'/v1/apps/{app_id}/inAppPurchasesV2')}
    for prod in ONE_TIME:
        pid = prod['productId']
        if pid in existing:
            a = existing[pid]['attributes']
            say(f'= {pid} exists ({a.get("inAppPurchaseType")}, {a.get("state")}); left as is')
            continue
        if DRY_RUN:
            say(f'+ would create {pid} ({prod["type"]}) "{prod["name"]}" at about €{prod["price"]:.2f}')
            continue
        iap = call('POST', '/v2/inAppPurchases', {'data': {'type': 'inAppPurchases', 'attributes': {
            'name': prod['name'], 'productId': pid, 'inAppPurchaseType': prod['type'],
            'reviewNote': prod['reviewNote'], 'familySharable': False},
            'relationships': {'app': {'data': {'type': 'apps', 'id': app_id}}}}})['data']
        iid = iap['id']
        call('POST', '/v1/inAppPurchaseLocalizations', {'data': {'type': 'inAppPurchaseLocalizations', 'attributes': {
            'locale': 'en-US', 'name': prod['name'], 'description': prod['description']},
            'relationships': {'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': iid}}}}})
        points = all_pages(f'/v2/inAppPurchases/{iid}/pricePoints', {'filter[territory]': BASE})
        pp, price = closest(points, prod['price'])
        call('POST', '/v1/inAppPurchasePriceSchedules', {
            'data': {'type': 'inAppPurchasePriceSchedules', 'relationships': {
                'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': iid}},
                'baseTerritory': {'data': {'type': 'territories', 'id': BASE}},
                'manualPrices': {'data': [{'type': 'inAppPurchasePrices', 'id': '${price0}'}]}}},
            'included': [{'type': 'inAppPurchasePrices', 'id': '${price0}', 'attributes': {'startDate': None},
                          'relationships': {'inAppPurchasePricePoint': {'data': {'type': 'inAppPurchasePricePoints', 'id': pp['id']}}}}]})
        call('POST', '/v1/inAppPurchaseAvailabilities', {'data': {'type': 'inAppPurchaseAvailabilities',
            'attributes': {'availableInNewTerritories': True}, 'relationships': {
                'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': iid}},
                'availableTerritories': {'data': [{'type': 'territories', 'id': t} for t in territories]}}}})
        say(f'+ created {pid} ({prod["type"]}) at €{price:.2f} in {BASE}, available in {len(territories)} territories')

    # ── Founding Coach ──
    groups = [g for g in all_pages(f'/v1/apps/{app_id}/subscriptionGroups')
              if g['attributes']['referenceName'] == GROUP_NAME]
    if not groups:
        raise SystemExit(f'No subscription group named "{GROUP_NAME}"')
    gid = groups[0]['id']
    subs = {s['attributes']['productId']: s for s in all_pages(f'/v1/subscriptionGroups/{gid}/subscriptions')}
    say(f'Group "{GROUP_NAME}": ' + ', '.join(f'{k} (level {v["attributes"].get("groupLevel")})' for k, v in subs.items()))
    f = FOUNDING
    if f['productId'] in subs:
        say(f'= {f["productId"]} exists; left as is')
    else:
        ref = subs.get(f['sameLevelAs'])
        if not ref:
            raise SystemExit(f'{f["sameLevelAs"]} is not in the group; create it first')
        level = ref['attributes']['groupLevel']
        if DRY_RUN:
            say(f'+ would create {f["productId"]} (auto-renewable, monthly) "{f["name"]}" at level {level} '
                f'(same as {f["sameLevelAs"]}) at about €{f["price"]:.2f}/month')
        else:
            sub = call('POST', '/v1/subscriptions', {'data': {'type': 'subscriptions', 'attributes': {
                'name': f['name'], 'productId': f['productId'], 'subscriptionPeriod': f['period'],
                'groupLevel': level, 'familySharable': False, 'reviewNote': f['reviewNote']},
                'relationships': {'group': {'data': {'type': 'subscriptionGroups', 'id': gid}}}}})['data']
            sid = sub['id']
            call('POST', '/v1/subscriptionLocalizations', {'data': {'type': 'subscriptionLocalizations', 'attributes': {
                'locale': 'en-US', 'name': f['name'], 'description': f['description']},
                'relationships': {'subscription': {'data': {'type': 'subscriptions', 'id': sid}}}}})
            call('POST', '/v1/subscriptionAvailabilities', {'data': {'type': 'subscriptionAvailabilities',
                'attributes': {'availableInNewTerritories': True}, 'relationships': {
                    'subscription': {'data': {'type': 'subscriptions', 'id': sid}},
                    'availableTerritories': {'data': [{'type': 'territories', 'id': t} for t in territories]}}}})
            points = all_pages(f'/v1/subscriptions/{sid}/pricePoints', {'filter[territory]': BASE})
            pp, price = closest(points, f['price'])
            # The base price plus Apple's equalized price in every other territory.
            targets = [pp] + all_pages(f'/v1/subscriptionPricePoints/{pp["id"]}/equalizations')
            for point in targets:
                call('POST', '/v1/subscriptionPrices', {'data': {'type': 'subscriptionPrices',
                    'attributes': {'startDate': None, 'preserveCurrentPrice': False}, 'relationships': {
                        'subscription': {'data': {'type': 'subscriptions', 'id': sid}},
                        'subscriptionPricePoint': {'data': {'type': 'subscriptionPricePoints', 'id': point['id']}}}}})
            say(f'+ created {f["productId"]} at level {level}, €{price:.2f}/month in {BASE}, '
                f'priced in {len(targets)} territories')

    # Price points the dry run would use (read-only, from an existing product).
    if DRY_RUN:
        sample = next(iter(existing.values()), None)
        if sample:
            points = all_pages(f'/v2/inAppPurchases/{sample["id"]}/pricePoints', {'filter[territory]': BASE})
            for prod in ONE_TIME:
                _, price = closest(points, prod['price'])
                say(f'  price point for {prod["productId"]}: €{price:.2f}')
        else:
            say('  (one-time price points are looked up once a one-time product exists; '
                'the closest to the target is used)')
        any_sub = next(iter(subs.values()), None)
        if any_sub and f['productId'] not in subs:
            points = all_pages(f'/v1/subscriptions/{any_sub["id"]}/pricePoints', {'filter[territory]': BASE})
            _, price = closest(points, f['price'])
            say(f'  price point for {f["productId"]}: €{price:.2f}/month')
    say('Done. Add a review screenshot to each new product in App Store Connect before submitting.')


if __name__ == '__main__':
    try:
        main()
    except KeyError as e:
        sys.exit(f'Missing environment variable {e} (is the App Store Connect integration attached?)')
