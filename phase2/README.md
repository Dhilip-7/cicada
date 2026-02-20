# SC Web App — Phase 2 README
## Encrypted Chat (AES-256-GCM + ECDH Key Exchange)

---

## 📁 Files in This Folder

| File | Purpose |
|------|---------|
| `server.py` | Python WebSocket + HTTP server |
| `database.py` | SQLite DB (users + encrypted messages) |
| `index.html` | Chat UI with login/register |
| `style.css` | Styling |
| `app.js` | Client JS with ECDH + AES-256-GCM |

---

## 🔒 What This Phase Adds

| Feature | Phase 1 | Phase 2 |
|---------|---------|---------|
| Message encryption | ❌ Plain text | ✅ AES-256-GCM |
| Key exchange | ❌ None | ✅ ECDH P-256 |
| User passwords | ❌ None | ✅ SHA-256 hashed |
| Message history | ❌ None | ✅ Encrypted in DB |
| Server sees content | ✅ YES | ❌ NO |
| Wireshark sees content | ✅ YES | ❌ NO (ciphertext only) |

---

## 🔑 How Key Exchange Works

```
Alice's Browser                Server                Bob's Browser
      │                           │                        │
      │── Generate ECDH keypair ──│                        │
      │── Send Alice's pubkey ───►│── Forward to Bob ─────►│
      │                           │   Generate ECDH keypair│
      │◄── Receive Bob's pubkey ──│◄── Send Bob's pubkey ──│
      │                           │                        │
      │ Derive shared AES key     │              Derive shared AES key
      │ (locally, never sent)     │              (locally, never sent)
      │                           │                        │
      │── AES-256-GCM(message) ──►│── Forward ciphertext ─►│
      │                           │                        │── Decrypt ──►
```

**The server only sees the encrypted ciphertext. It cannot read messages.**

---

## 🖥️ Setup Instructions

### Step 1 — Install dependencies (server laptop)

```bash
pip install websockets aiohttp
```

### Step 2 — Find your server IP

```bash
# Linux/Mac:
hostname -I
# Windows:
ipconfig
```

---

## 🔧 WHERE TO CHANGE THE IP ADDRESS

### In `app.js` (CLIENT laptop — the one opening the HTML):

```javascript
// Lines 13-14 — CHANGE THESE:
const SERVER_IP = "192.168.1.100";   // ← YOUR SERVER LAPTOP'S IP
const WS_PORT   = 8002;              // WebSocket port
const HTTP_PORT = 8003;              // HTTP API port
```

### In `server.py` (optional — change ports only):

```python
SERVER_WS_PORT   = 8002   # WebSocket port
SERVER_HTTP_PORT = 8003   # HTTP API port
```

---

## 🚀 How to Run

### Server laptop:

```bash
cd SC_WebApp/phase2
python server.py
```

### Client laptop(s):

1. Edit `app.js` → set `SERVER_IP`
2. Open `index.html` in browser
3. **Register** a new account (username + password)
4. **Sign in** with your credentials
5. Open on another device, register a different user
6. Click a user to start an encrypted chat

---

## 📊 What the Server Logs Show (Phase 2)

```
[2026-02-18 08:00:01] [CONNECT] New connection | IP: 192.168.1.5
[2026-02-18 08:00:02] [AUTH] User 'alice' authenticated | IP: 192.168.1.5 | Packet: 52B
[2026-02-18 08:00:15] [CONNECT] New connection | IP: 192.168.1.8
[2026-02-18 08:00:16] [AUTH] User 'bob' authenticated | IP: 192.168.1.8 | Packet: 48B
[2026-02-18 08:00:20] [KEY EXCHANGE 🔑] 'alice' (192.168.1.5) → 'bob' | ECDH P-256 public key sent | Packet: 312B
[2026-02-18 08:00:20] [KEY EXCHANGE 🔑] Forwarded ECDH public key: 'alice' → 'bob' | Secure channel being established...
[2026-02-18 08:00:21] [KEY EXCHANGE 🔑] 'bob' (192.168.1.8) → 'alice' | ECDH P-256 public key sent | Packet: 312B
[2026-02-18 08:00:30] [MSG 🔒 ENCRYPTED] FROM: 'alice' (192.168.1.5) → TO: 'bob' (192.168.1.8) | Size: 256B | Content: [AES-256-GCM ENCRYPTED — UNREADABLE]
```

**Notice:** The server shows the key exchange happening, but the message content is `[ENCRYPTED — UNREADABLE]`.

---

## 🗄️ Database Schema

### `users` table
| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER | Primary key |
| `username` | TEXT UNIQUE | Username |
| `password_hash` | TEXT | SHA-256 of password |
| `created_at` | DATETIME | Registration time |

### `messages` table
| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER | Primary key |
| `from_user` | TEXT | Sender username |
| `to_user` | TEXT | Recipient username |
| `encrypted_content` | TEXT | AES-256-GCM ciphertext (base64) |
| `iv` | TEXT | Initialization vector (base64) |
| `timestamp` | DATETIME | Message time |

---

## 🔴 What Wireshark Sees in Phase 2

```
Frame: WebSocket Message
Data: {"type":"secure-message","from":"alice","encryptedContent":"7k2mX9pQ...","iv":"aBcD1234..."}
```

The attacker sees:
- ✅ IP addresses (source and destination)
- ✅ Packet sizes
- ✅ Timestamps
- ✅ That a message was sent
- ❌ **Cannot read the message content** (AES-256-GCM encrypted)

**→ Proceed to Phase 3 to hide even the metadata.**
