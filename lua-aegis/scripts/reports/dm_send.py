# - one-shot: DM the release PDF to the admin user ids via the management bot token - \\
# - reads token from lua-aegis-bot/.env; never prints it. urllib multipart (no deps). - \\

import json
import os
import ssl
import urllib.request

__root   = '/Users/hillaryabigail/Downloads/lua-aegis-stack'
__env    = os.path.join(__root, 'lua-aegis-bot', '.env')
__pdf    = os.path.join(__root, 'LuaAegis_Loader_Release_Report.pdf')
__admins = ['713377329623072822', '1118453649727823974']
__ua     = 'LuaAegisBot (https://luaegis.net, 1.0)'

__msg = (
    '**Lua Aegis - Loader Release Report (retest end-to-end)**\n'
    'Ringkasan: load 0.03-0.15s (payload 50-500KB), 60fps flat, 0 frame <60, 0 vuln loader. '
    'Anti-tamper trip (meta_hook:os) -> crash, script user gak ke-execute. Fix 12h kick: clock '
    're-anchor (resync tiap 30 menit). Obfuscated build via Luraph VPS = pending build '
    'v1784900932 (sha b4a2172f), tinggal promote "update now?" (zero-kick). Rewards + Store: NOT '
    'ready (out of scope). Full detail di PDF.'
)


def __token():

    with open(__env) as fh:
        for ln in fh:
            if ln.startswith('DISCORD_TOKEN='):
                v = ln.split('=', 1)[1].strip()
                return v.strip('"').strip("'")
    raise SystemExit('no DISCORD_TOKEN')


def __api(url, token, data=None, ctype=None, method='POST'):

    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('Authorization', 'Bot ' + token)
    req.add_header('User-Agent', __ua)
    if ctype:
        req.add_header('Content-Type', ctype)
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=40, context=ctx) as resp:
        return json.loads(resp.read().decode('utf-8'))


def __open_dm(token, uid):

    body = json.dumps({'recipient_id': uid}).encode('utf-8')
    return __api('https://discord.com/api/v10/users/@me/channels', token, body, 'application/json')['id']


def __send(token, chid, pdf_bytes):

    boundary = '----aegisdm7be91f'
    parts = []
    parts.append(('--' + boundary).encode())
    parts.append(b'Content-Disposition: form-data; name="payload_json"')
    parts.append(b'Content-Type: application/json')
    parts.append(b'')
    parts.append(json.dumps({'content': __msg}).encode('utf-8'))
    parts.append(('--' + boundary).encode())
    parts.append(b'Content-Disposition: form-data; name="files[0]"; filename="LuaAegis_Loader_Release_Report.pdf"')
    parts.append(b'Content-Type: application/pdf')
    parts.append(b'')
    parts.append(pdf_bytes)
    parts.append(('--' + boundary + '--').encode())
    body = b'\r\n'.join(parts)
    ctype = 'multipart/form-data; boundary=' + boundary
    return __api('https://discord.com/api/v10/channels/%s/messages' % chid, token, body, ctype)


def main():

    token = __token()
    with open(__pdf, 'rb') as fh:
        pdf_bytes = fh.read()
    print('pdf_bytes', len(pdf_bytes))
    for uid in __admins:
        try:
            chid = __open_dm(token, uid)
            res  = __send(token, chid, pdf_bytes)
            print('UID', uid, 'ch', chid, 'SENT msg_id', res.get('id'))
        except urllib.error.HTTPError as e:
            print('UID', uid, 'HTTP', e.code, e.read().decode('utf-8', 'ignore')[:220])
        except Exception as e:
            print('UID', uid, 'ERR', repr(e)[:220])


main()
