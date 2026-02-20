# SC Web App — Phase 1 README
## Plain Text Chat (Educational Baseline)

---

## 📁 Files in This Folder

| File | Purpose |
|------|---------|
| `server.py` | Python WebSocket + HTTP server |
| `database.py` | SQLite database helper (usernames only) |
| `index.html` | Chat UI (open in browser) |
| `style.css` | Styling |
| `app.js` | Client-side JavaScript |

---

## ⚠️ What This Phase Demonstrates

**Phase 1 is intentionally insecure.** It shows the baseline threat:

- Messages travel as **plain text** over the network
- Anyone using **Wireshark** or any packet sniffer can read every message
- The server logs **username, IP address, message content, timestamp, and packet size**
- This is exactly what happens with unencrypted chat apps

---

## 🖥️ Setup Instructions

### Step 1 — Install Python dependencies (on the server laptop)

```bash
pip install websockets aiohttp
```

### Step 2 — Find your server laptop's IP address

**On Linux/Mac:**
```bash
ip addr show   # or: hostname -I
```
**On Windows:**
```cmd
ipconfig
```
Look for your local IP, e.g. `192.168.1.100`

---

## 🔧 WHERE TO CHANGE THE IP ADDRESS

### In `app.js` (on the CLIENT laptop — the one opening the HTML file):

```javascript
// Line 10 — CHANGE THIS:
const SERVER_IP = "192.168.1.100";   // ← PUT YOUR SERVER LAPTOP'S IP HERE
```

### In `server.py` (optional — only if you want to change ports):

```python
# Lines 29-31
SERVER_HOST     = "0.0.0.0"    # Keep as 0.0.0.0 (listens on all interfaces)
SERVER_WS_PORT  = 8001         # WebSocket port
SERVER_HTTP_PORT = 8000        # HTTP API port
```

---

## 🚀 How to Run

### On the SERVER laptop:

```bash
cd SC_WebApp/phase1
python server.py
```

You should see:
```
=================================================================
  SC Web Application — Phase 1 Server (PLAIN TEXT)
  ⚠️  WARNING: All messages are logged in PLAIN TEXT!
  WebSocket : ws://0.0.0.0:8001
  HTTP API  : http://0.0.0.0:8000
=================================================================
[DB] Phase 1 database initialized → phase1_users.db
[SERVER] WebSocket server started on ws://0.0.0.0:8001
[SERVER] HTTP API started on http://0.0.0.0:8000
[SERVER] Waiting for connections...
```

### On the CLIENT laptop(s):

1. Edit `app.js` — set `SERVER_IP` to your server's IP
2. Open `index.html` in a web browser (Chrome, Firefox, Edge)
   - **No web server needed** — just double-click the file or drag it into the browser
3. Enter a username and click **Join Chat**
4. Open the same file on another device, enter a different username
5. You should both appear in each other's online user list
6. Click a username to start chatting

---

## 📊 What the Server Logs Show (Phase 1)

When users connect and chat, the server terminal shows **everything**:

```
[2026-02-18 08:00:01] [CONNECT] New connection from IP: 192.168.1.5
[2026-02-18 08:00:02] [JOIN] User 'alice' connected | IP: 192.168.1.5 | Packet: 38B
[2026-02-18 08:00:15] [CONNECT] New connection from IP: 192.168.1.8
[2026-02-18 08:00:16] [JOIN] User 'bob' connected | IP: 192.168.1.8 | Packet: 36B
[2026-02-18 08:00:30] [MSG ⚠️ PLAIN] FROM: 'alice' (192.168.1.5) → TO: 'bob' (192.168.1.8) | Size: 72B | Content: "Hey Bob, what's the plan for tomorrow?"
[2026-02-18 08:00:35] [MSG ⚠️ PLAIN] FROM: 'bob' (192.168.1.8) → TO: 'alice' (192.168.1.5) | Size: 55B | Content: "Meet at 9am at the usual place"
```

**This is the threat.** An attacker with Wireshark on the same network sees the same data.

---

## 🗄️ Database

The SQLite database (`phase1_users.db`) stores only:

| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER | Auto-increment primary key |
| `username` | TEXT UNIQUE | The unique username |
| `created_at` | DATETIME | When the user first joined |

**No passwords are stored in Phase 1.** Anyone can use any username (first come, first served while online).

---

## 🌐 Network Diagram

```
[Client Laptop A]          [Server Laptop]          [Client Laptop B]
  192.168.1.5                192.168.1.100             192.168.1.8
  index.html                 server.py                 index.html
  app.js          ←──────→   WebSocket :8001  ←──────→  app.js
                             SQLite DB
                             
                    ↑
              [Attacker with Wireshark]
              Can read ALL messages here!
```

---

## 🔴 Security Threat Summary

| Threat | Status |
|--------|--------|
| Message content visible on network | ✅ YES (plain text) |
| Username visible | ✅ YES |
| IP addresses exposed | ✅ YES |
| Wireshark can read messages | ✅ YES |
| Server can read messages | ✅ YES |

**→ Proceed to Phase 2 to add encryption.**

---

## 🔧 Troubleshooting

| Problem | Solution |
|---------|----------|
| "Cannot connect to server" | Check `SERVER_IP` in `app.js` matches your server's IP |
| "Username already taken" | Someone else online has that name. Choose another. |
| Server won't start | Run `pip install websockets aiohttp` |
| Can't open HTML file | Try right-click → Open with → Chrome/Firefox |
| Firewall blocking | Allow ports 8000 and 8001 through your firewall |

**On Linux (allow ports through firewall):**
```bash
sudo ufw allow 8000
sudo ufw allow 8001
```

**On Windows (allow ports):**
```
Windows Defender Firewall → Advanced Settings → Inbound Rules → New Rule → Port → 8000, 8001
```
