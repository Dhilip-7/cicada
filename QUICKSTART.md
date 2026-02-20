# SC Web Application — Quick Start Guide
## All 4 Phases

---

## ⚡ Prerequisites (all phases)

```bash
pip install websockets aiohttp
```

---

## 🔧 Step 1 — Set Your Server IP

In **each phase's `app.js`**, find this line near the top and change it:

```javascript
const SERVER_IP = "192.168.1.100";  // ← CHANGE TO YOUR SERVER LAPTOP'S IP
```

**Find your IP:**
```bash
hostname -I        # Linux/Mac
ipconfig           # Windows
```

---

## 🚀 Phase 1 — Plain Text Chat

> **Goal:** See the threat. Server logs every message in plain text.

**Ports:** WebSocket `8000` · HTTP `8001`

```bash
cd SC_WebApp/phase1
python server.py
```

Open **`http://SERVER_IP:8000`** in browser (or open `phase1/index.html` directly as a file).

- Enter a username → start chatting
- Watch the **server terminal** — it prints every message, IP, and packet size
- 🔴 This is the threat model that Phases 2–4 defend against

---

## 🔒 Phase 2 — Encrypted Chat

> **Goal:** Messages are AES-256-GCM encrypted. Server cannot read content.

**Ports:** WebSocket `8002` · HTTP `8003`

```bash
cd SC_WebApp/phase2
python server.py
```

Open **`http://SERVER_IP:8003`** in browser.

- **Register** a new account (username + password)
- **Sign in** → select a user → chat
- Key exchange happens automatically (ECDH P-256)
- Watch the server terminal — it shows `[AES-256-GCM ENCRYPTED — UNREADABLE]`

---

## 🛡️ Phase 3 — Traffic Obfuscation

> **Goal:** Even metadata is hidden. Padding + dummy traffic + jitter.

**Ports:** WebSocket `8004` · HTTP `8005`

```bash
cd SC_WebApp/phase3
python server.py
```

Open **`http://SERVER_IP:8005`** in browser.

- Register + sign in → chat
- Watch the **Live Traffic Stats** panel in the sidebar
- Server terminal shows `UNKNOWN (real or dummy?)` for every packet
- All packets are the same size (512B/1KB/4KB/8KB buckets)

---

## 🌐 Phase 4 — Android PWA + WAN

> **Goal:** Deploy over the internet. Install on Android home screen.

**Ports:** WebSocket `8006` · HTTP/PWA `8007`

```bash
cd SC_WebApp/phase4
python server.py
```

**LAN:** Open `http://SERVER_IP:8007` in browser.

**WAN (internet):**
1. Forward ports `8006` and `8007` on your router to the server laptop
2. Get your public IP: `curl ifconfig.me`
3. Set `SERVER_IP` to your public IP in `app.js`
4. Change `ws://` → `wss://` and `http://` → `https://` (requires SSL cert)

**Android install:**
1. Open `http://SERVER_IP:8007` in **Chrome for Android**
2. Tap **⋮ menu → "Add to Home Screen"**
3. App installs like a native app — no Play Store needed

**SSL (for WAN/HTTPS):**
```bash
# Generate self-signed cert:
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes

# Run with SSL:
python server.py --ssl --cert cert.pem --key key.pem
```

---

## 📋 Phase Comparison

| | Phase 1 | Phase 2 | Phase 3 | Phase 4 |
|--|---------|---------|---------|---------|
| **Encryption** | ❌ | ✅ AES-256-GCM | ✅ | ✅ |
| **Key exchange** | ❌ | ✅ ECDH P-256 | ✅ | ✅ |
| **Padding** | ❌ | ❌ | ✅ 512B–8KB | ✅ |
| **Dummy traffic** | ❌ | ❌ | ✅ | ✅ |
| **Jitter** | ❌ | ❌ | ✅ | ✅ |
| **PWA/Android** | ❌ | ❌ | ❌ | ✅ |
| **WAN/SSL** | ❌ | ❌ | ❌ | ✅ |
| **Server sees content** | ✅ YES | ❌ NO | ❌ NO | ❌ NO |

---

## 📁 Per-Phase READMEs

Each phase has a detailed README with full explanations:

- [`phase1/README.md`](phase1/README.md) — Threat model, plain text logging
- [`phase2/README.md`](phase2/README.md) — ECDH key exchange diagram, DB schema
- [`phase3/README.md`](phase3/README.md) — Defense layer details, Wireshark comparison
- [`phase4/README.md`](phase4/README.md) — WAN setup, port forwarding, Tor onion routing

---

## 🔥 Firewall Rules (if needed)

```bash
sudo ufw allow 8000 8001 8002 8003 8004 8005 8006 8007
```

---

## ❓ Why Not Steganography?

See [`WHY_NOT_STEGANOGRAPHY.md`](WHY_NOT_STEGANOGRAPHY.md) for the full explanation.
