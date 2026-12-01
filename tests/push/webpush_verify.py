# Vérification indépendante (bibliothèque « cryptography ») du chiffrement RFC 8291 et du jeton VAPID
import base64, json, os, struct, subprocess, sys
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, hmac, serialization
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
unb = lambda s: base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))
def H(k, d): h = hmac.HMAC(k, hashes.SHA256()); h.update(d); return h.finalize()
ua = ec.generate_private_key(ec.SECP256R1()); ua_pub = ua.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
auth = os.urandom(16)
json.dump({'p256dh': b64u(ua_pub), 'auth': b64u(auth)}, open('/tmp/push_sub.json', 'w'))
subprocess.run(['node', 'tests/push/webpush_check.mjs'], check=True, stderr=subprocess.DEVNULL)
o = json.load(open('/tmp/push_out.json')); body = base64.b64decode(o['body'])
ok = 0; fail = 0
def check(name, cond):
    global ok, fail
    print(('OK    ' if cond else 'ÉCHEC ') + name); ok += cond; fail += (not cond)
salt, rs, idlen = body[:16], struct.unpack('>I', body[16:20])[0], body[20]
as_pub = body[21:21 + idlen]; ct = body[21 + idlen:]
check('en-tête aes128gcm (rs 4096, clé 65 octets)', rs == 4096 and idlen == 65)
peer = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub)
secret = ua.exchange(ec.ECDH(), peer)
ikm = H(H(auth, secret), b'WebPush: info\x00' + ua_pub + as_pub + b'\x01')
prk = H(salt, ikm)
cek = H(prk, b'Content-Encoding: aes128gcm\x00\x01')[:16]; nonce = H(prk, b'Content-Encoding: nonce\x00\x01')[:12]
try:
    pt = AESGCM(cek).decrypt(nonce, ct, None)
    check('déchiffrement par le « téléphone »', pt.endswith(b'\x02'))
    check('contenu intact (accents, emoji)', pt[:-1].decode() == o['msg'])
except Exception as e: check('déchiffrement : ' + repr(e), False)
t = o['auth'].split('t=')[1].split(',')[0]; k = o['auth'].split('k=')[1]
h, c, s = t.split('.'); claims = json.loads(unb(c))
check('jeton VAPID : audience = service de notification', claims['aud'] == 'https://fcm.googleapis.com' and claims['sub'].startswith('mailto:'))
pubkey = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), unb(k)); sig = unb(s)
try:
    pubkey.verify(encode_dss_signature(int.from_bytes(sig[:32], 'big'), int.from_bytes(sig[32:], 'big')), f'{h}.{c}'.encode(), ec.ECDSA(hashes.SHA256())); check('signature VAPID valide', True)
except Exception: check('signature VAPID valide', False)
st = {r['endpoint'].split('/')[2]: r['status'] for r in o['results']}
check('envoi Google réussi (201) et abonnement expiré signalé (410)', st.get('fcm.googleapis.com') == 201 and st.get('web.push.apple.com') == 410)
check('adresse non officielle refusée sans appel réseau', st.get('pirate.example.com') == 0 and all('pirate' not in x['url'] for x in o['calls']))
check('requête incomplète refusée (400)', o['bad'] == 400)
hd = o['calls'][0]['headers']
check('en-têtes Web Push (aes128gcm, TTL, urgence)', hd['Content-Encoding'] == 'aes128gcm' and hd['TTL'] == '86400' and hd['Urgency'] == 'high')
print(f'Notifications push : {ok}/{ok + fail} vérifications réussies'); sys.exit(1 if fail else 0)
