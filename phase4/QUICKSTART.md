# Phase 4 Quick Start Guide 🚀

This phase combines **End-to-End Encryption** with **Traffic Obfuscation** and delivers it as a **Progressive Web App (PWA)** that can be installed on Android, iOS, and Desktop.

It is designed to be deployed over the **Internet (WAN)** using a tool like `ngrok` or port forwarding.

---

## 1. Prerequisites
- **Python 3.9+**
- Dependencies:
  ```bash
  pip install aiohttp
  ```
- (Optional) **ngrok** for easy WAN access: [Download ngrok](https://ngrok.com/download)

---

## 2. Local Area Network (LAN) Setup
Best for testing between devices on the same Wi-Fi.

1.  **Start the Server**:
    ```bash
    cd phase4
    python server.py
    ```
    *Server runs on port **8007** (HTTP + WebSocket).*

2.  **Find your Computer's IP**:
    - Windows: `ipconfig`
    - Mac/Linux: `ifconfig` or `ip a`
    - *Example: `192.168.1.15`*

3.  **Connect**:
    - Open browser on Phone/Laptop: `http://192.168.1.15:8007`
    - **Note**: Encryption works, but PWA installation might be blocked by browsers on non-localhost HTTP (security restriction). For true PWA experience, use **WAN Setup** below (HTTPS).

---

## 3. WAN Setup (Public Internet) — ⭐️ Recommended
Expose your local server to the internet securely using `ngrok`. This gives you **HTTPS**, which is required for:
- Service Workers (Offline support)
- PWA Installation ("Add to Home Screen")
- Crypto API (on some strict browsers)

### Option A: Using ngrok (Easiest)
1.  **Start the Server** (keep it running):
    ```bash
    python server.py
    ```

2.  **Start ngrok** (in a new terminal):
    ```bash
    ngrok http 8007
    ```

3.  **Connect**:
    - Copy the `https://xxxx-xxxx.ngrok-free.app` URL.
    - Send it to your friends or open it on your phone.
    - **No config changes needed!** The app automatically detects the URL.

### Option B: Using SSH Serveo
No installation required.
```bash
ssh -R 80:localhost:8007 serveo.net
```
- Open the URL provided by Serveo (e.g., `https://algo.serveo.net`).

---

## 4. Installing as an App (PWA) 📱
Once you open the **HTTPS** URL on your mobile device:

### Android (Chrome)
1.  You might see a **"Install SC Chat"** prompt at the top/bottom. Tap it!
2.  If not, tap **Three Dots (⋮)** -> **"Add to Home Screen"** or **"Install App"**.
3.  The app will appear in your App Drawer with the purple icon. It runs fullscreen like a native app.

### iOS (Safari)
1.  Tap the **Share** button (Square with arrow up).
2.  Scroll down and tap **"Add to Home Screen"**.
3.  Launch it from your home screen to get the fullscreen experience.

### Desktop (Chrome/Edge)
1.  Look for the **Install icon** (Monitor with down arrow) in the address bar.
2.  Click it to install as a standalone desktop app.

---

## 5. Interpreting the "Intercepted" Logs 🕵️‍♂️
The server logs act like a wiretap/sniffer ("Man-in-the-Middle"). Here is what you will see:

-   **Blue/Cyan Headers**: Metadata that *cannot* be hidden (Source IP, Destination IP, Packet Size).
-   **Magenta [SERVER]**: Internal server events.
-   **Green 🔒**: Encrypted content (AES-256-GCM). The server *cannot* read this.
-   **Teal 🛡️**: Obfuscated Traffic.
    -   **"Real"**: Actual message (padded to fixed bucket size).
    -   **"Dummy"**: Fake noise packets to hide traffic patterns.

**Example Log:**
```text
================================================================================
[12:34:56] PACKET INTERCEPTED
Source IP:       192.168.0.105
Message Type:    secure-message
Packet Size:     1024 bytes (Bucket: 1024B)
🛡️  OBFUSCATED MSG:
  "[Padded Encrypted Blob] 1024B (Real #23)"
================================================================================
```
*This proves that even if an attacker (or the server admin) captures the packets, they can't tell the difference between a short "Hi" and a long paragraph, nor distinguish real messages from dummy heartbeats!*
