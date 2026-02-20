# SC Web App — Phase 4 README
## Android PWA + WAN Deployment

---

## 📁 Files in This Folder

| File | Purpose |
|------|---------|
| `server.py` | Python server (serves PWA + WebSocket + HTTP API) |
| `database.py` | SQLite DB |
| `index.html` | PWA-ready chat UI |
| `style.css` | Styling |
| `app.js` | Client JS (all security layers + PWA) |
| `manifest.json` | PWA manifest (Android home screen install) |
| `sw.js` | Service worker (offline support) |

---

## 🔐 All Security Layers Active

| Layer | Status | Description |
|-------|--------|-------------|
| ECDH P-256 | ✅ | Key exchange |
| AES-256-GCM | ✅ | Message encryption |
| Padding | ✅ | 512B/1KB/4KB/8KB buckets |
| Dummy traffic | ✅ | Heartbeat every 5–10s |
| Jitter | ✅ | 100–1000ms random delay |
| PWA | ✅ | Android home screen install |
| WAN | ✅ | Works over the internet |

---

## 🚀 Quick Start
**See [QUICKSTART.md](QUICKSTART.md) for detailed instructions on WAN/ngrok setup and PWA installation.**

---

## 🔧 Configuration
The app now **automatically detects** your server's IP and port.
- **LAN:** Just open `http://YOUR_SERVER_IP:8007`
- **WAN:** Use `ngrok http 8007` and open the ngrok URL.

### Ports
- **8007**: Single port for HTTP (Frontend + API) AND WebSocket.

---

## 🚀 How to Run

### Server:
```bash
cd SC_WebApp/phase4
python server.py
# Runs on port 8007
```

### Client (WAN with ngrok):
1. `ngrok http 8007`
2. Open the https URL provided by ngrok.
3. **That's it!** No code changes needed.

---

## 📱 Android PWA Installation
1. Open the app in **Chrome for Android**
2. Tap **"Install SC Chat"** or "Add to Home Screen"
3. The app installs like a native app.

**Requirements:**
- Must be served over **HTTPS** (ngrok provides this) or localhost.

---

## 🌐 Firewall Rules
If running on a VPS or LAN without ngrok:
```bash
sudo ufw allow 8007
```
