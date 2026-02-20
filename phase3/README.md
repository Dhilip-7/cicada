# SC Web App — Phase 3 README
## Traffic Obfuscation (Padding + Dummy Traffic + Jitter)

---

## 📁 Files in This Folder

| File | Purpose |
|------|---------|
| `server.py` | Python server (sees only constant bucket sizes) |
| `database.py` | SQLite DB (users + encrypted messages) |
| `index.html` | Chat UI with live traffic stats |
| `style.css` | Styling |
| `app.js` | Client JS with all 3 defense layers |

---

## 🛡️ What This Phase Adds (Over Phase 2)

| Feature | Phase 2 | Phase 3 |
|---------|---------|---------|
| Message encryption | ✅ AES-256-GCM | ✅ AES-256-GCM |
| Packet size varies | ✅ YES (leaks length) | ❌ NO (fixed buckets) |
| Traffic pattern visible | ✅ YES | ❌ NO (constant stream) |
| Send timing visible | ✅ YES | ❌ NO (jitter applied) |
| Dummy traffic | ❌ None | ✅ Every 5–10 seconds |

---

## 🛡️ Defense Layer Details

### Layer 1: Padding / Traffic Shaping

Messages are padded to the next fixed "bucket" size:

```
Bucket sizes: 512B → 1KB → 4KB → 8KB

Example:
  Message "Hi!" = 40 bytes
  → Padded to 512B bucket (add 472 bytes of noise)
  → Attacker sees: 512B packet (every time)
  → Cannot tell if message is "Hi!" or "The nuclear launch codes are..."
```

### Layer 2: Dummy Traffic (Heartbeat)

```
Timeline (what Wireshark sees):
  T+0s:   512B packet  ← could be real or dummy
  T+6s:   512B packet  ← could be real or dummy
  T+11s:  512B packet  ← could be real or dummy
  T+15s:  512B packet  ← could be real or dummy
  
  Attacker cannot tell WHEN you are actually chatting!
```

### Layer 3: Temporal Jitter

```
User presses Enter at T=0ms
  → Random delay: 100–1000ms
  → Message actually sent at T=347ms (for example)
  
  Attacker cannot correlate "message sent" to real-world events
  (e.g., cannot tell "Alice sent a message right after the news broke")
```

---

## 🔧 WHERE TO CHANGE THE IP ADDRESS

### In `app.js` (CLIENT laptop):

```javascript
// Lines 15-16 — CHANGE THESE:
const SERVER_IP = "192.168.1.100";   // ← YOUR SERVER LAPTOP'S IP
const WS_PORT   = 8004;
const HTTP_PORT = 8005;
```

### In `server.py` (optional):

```python
SERVER_WS_PORT   = 8004
SERVER_HTTP_PORT = 8005
```

---

## 🚀 How to Run

### Server laptop:

```bash
cd SC_WebApp/phase3
python server.py
```

### Client laptop(s):

1. Edit `app.js` → set `SERVER_IP`
2. Open `index.html` in browser
3. Register + login
4. Start chatting — watch the **Live Traffic Stats** panel in the sidebar

---

## 📊 What the Server Logs Show (Phase 3)

```
[2026-02-18 08:00:01] [CONNECT] New connection | IP: 192.168.1.5
[2026-02-18 08:00:02] [AUTH] User 'alice' connected | IP: 192.168.1.5
[2026-02-18 08:00:07] [TRAFFIC 🛡️] IP: 192.168.1.5 | Bucket: 512B | Type: UNKNOWN (real=0, dummy=1)
[2026-02-18 08:00:12] [TRAFFIC 🛡️] IP: 192.168.1.5 | Bucket: 512B | Type: UNKNOWN (real=0, dummy=2)
[2026-02-18 08:00:17] [MSG 🛡️ OBFUSCATED] FROM: 192.168.1.5 → TO: 192.168.1.8 | Bucket: 512B (constant) | Type: UNKNOWN (real or dummy?)
[2026-02-18 08:00:22] [TRAFFIC 🛡️] IP: 192.168.1.5 | Bucket: 512B | Type: UNKNOWN (real=1, dummy=3)
```

**The server cannot tell real messages from dummy heartbeats!**

---

## 🔴 What Wireshark Sees in Phase 3

```
Frame 1: 512 bytes  (real? dummy? unknown)
Frame 2: 512 bytes  (real? dummy? unknown)
Frame 3: 512 bytes  (real? dummy? unknown)
Frame 4: 512 bytes  (real? dummy? unknown)
```

All packets look identical. The attacker sees:
- ✅ IP addresses (still visible — use Tor/VPN to hide these)
- ❌ Cannot determine packet content (encrypted)
- ❌ Cannot determine message length (padded)
- ❌ Cannot determine when real messages are sent (jitter)
- ❌ Cannot determine if user is actively chatting (dummy traffic)

---

## 🔧 Troubleshooting

Same as Phase 1. Ports to allow: **8004** and **8005**.

```bash
sudo ufw allow 8004
sudo ufw allow 8005
```

**→ Proceed to Phase 4 for WAN/Android deployment.**
