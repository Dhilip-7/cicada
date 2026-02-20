"""
SC Web Application — Phase 4 Server
====================================
ANDROID PWA + WAN DEPLOYMENT
• All Phase 3 features: encryption + padding + dummy traffic + jitter
• Serves the PWA frontend directly (no separate HTTP server needed)
• HTTPS-ready (with SSL cert) for WAN deployment
• Adds /api/ping for network diagnostics
• Adds CORS headers for cross-origin PWA access

Requirements:
    pip install websockets aiohttp

Usage (LAN):
    python server.py

Usage (WAN with SSL — optional):
    python server.py --ssl --cert cert.pem --key key.pem

⚠️  CHANGE YOUR SERVER IP in the CONFIG section below!
"""

import asyncio
import json
import sys
import os
import datetime
import secrets as sec_mod
import argparse

try:
    import aiohttp
    from aiohttp import web
except ImportError:
    print("[ERROR] Missing dependencies. Run:  pip install aiohttp")
    sys.exit(1)

# ─── CONFIG — CHANGE THIS ─────────────────────────────────────────────────────
SERVER_HOST      = "0.0.0.0"
SERVER_PORT      = 8007
FRONTEND_DIR     = os.path.dirname(__file__)   # Serve PWA files from this folder
# ──────────────────────────────────────────────────────────────────────────────

sys.path.insert(0, os.path.dirname(__file__))
from database import init_db, register_user, login_user, store_message, get_messages

connected_clients: dict[str, dict] = {}
sessions: dict[str, str] = {}
traffic_stats = {"real": 0, "dummy": 0, "total_bytes": 0, "wan_connections": 0}

BUCKETS = [512, 1024, 4096, 8192]


# ─── ANSI Colors ──────────────────────────────────────────────────────────────
class C:
    RESET   = "\033[0m"
    BOLD    = "\033[1m"
    DIM     = "\033[2m"
    RED     = "\033[91m"
    GREEN   = "\033[92m"
    YELLOW  = "\033[93m"
    BLUE    = "\033[94m"
    MAGENTA = "\033[95m"
    CYAN    = "\033[96m"
    WHITE   = "\033[97m"
    GRAY    = "\033[90m"
    TEAL    = "\033[38;5;51m"


def intercept_log(packet_type: str, src_ip: str, dst_ip: str, username: str, size: int, content_label: str, content: str, content_color: str):
    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    sep = f"{C.CYAN}{'='*80}{C.RESET}"
    print(sep)
    print(f"{C.WHITE}{C.BOLD}[{ts}] PACKET INTERCEPTED{C.RESET}")
    print(f"{C.CYAN}{'Source IP:':<16} {C.WHITE}{src_ip}{C.RESET}")
    print(f"{C.CYAN}{'Destination IP:':<16} {C.WHITE}{dst_ip}{C.RESET}")
    print(f"{C.CYAN}{'Username:':<16} {C.WHITE}{username}{C.RESET}")
    print(f"{C.CYAN}{'Message Type:':<16} {C.WHITE}{packet_type}{C.RESET}")
    print(f"{C.CYAN}{'Packet Size:':<16} {C.WHITE}{size} bytes (Bucket: {get_bucket(size)}B){C.RESET}")
    print(f"{C.TEAL}{C.BOLD}🛡️  {content_label}{C.RESET}")
    print(f"  {content_color}\"{content}\"{C.RESET}")
    print(sep)
    print()


def log(tag: str, msg: str):
    ts = datetime.datetime.now().strftime("%H:%M:%S")
    color = C.MAGENTA if tag == "SERVER" else C.GRAY
    if tag == "ERROR": color = C.RED
    print(f"  {C.GRAY}{C.DIM}{ts}{C.RESET}  {color}{tag:<16}{C.RESET}  {msg}")


def log_connect(ip: str, is_wan: bool):
    tag = "WAN CONNECT 🌐" if is_wan else "CONNECT"
    log(tag, f"Connection from {ip}")


def log_disconnect(username: str, ip: str):
    log("DISCONNECT", f"User '{username}' | IP: {ip}")


def log_auth(username: str, ip: str, bucket: int, is_wan: bool):
    label = "WAN AUTH 🌐" if is_wan else "LAN AUTH"
    intercept_log("AUTHENTICATION", ip, "SERVER", username, bucket, f"OBFUSCATED ({label}):", f"[Padded Auth Payload] {bucket}B", C.MAGENTA)


def log_key_exchange(frm: str, ip: str, to: str, bucket: int):
    intercept_log("KEY EXCHANGE", ip, "PEER", f"{frm} → {to}", bucket, "OBFUSCATED KEX:", f"[Padded ECDH Key] {bucket}B", C.YELLOW)


def log_real_msg(from_ip: str, to_ip: str, bucket: int, real: int):
    intercept_log("CHAT MESSAGE", from_ip, to_ip, "???", bucket, "OBFUSCATED MSG:", f"[Padded Encrypted Blob] {bucket}B (Real #{real})", C.TEAL)


def log_dummy(ip: str, bucket: int, dummy: int):
    intercept_log("DUMMY TRAFFIC", ip, "SERVER", "???", bucket, "OBFUSCATED MSG:", f"[Padded Dummy Noise] {bucket}B (Dummy #{dummy})", C.GRAY)


def banner(ssl_mode: bool):
    proto = "wss" if ssl_mode else "ws"
    http_proto = "https" if ssl_mode else "http"
    print()
    print(f"{C.TEAL}{C.BOLD}  SC Web Application — Phase 4 Server (PWA + WAN){C.RESET}")
    print(f"{C.TEAL}  🌐 Serving PWA frontend + WebSocket + HTTP API{C.RESET}")
    print(f"  {'🔐 SSL/TLS enabled — WAN ready!' if ssl_mode else '⚠️  No SSL — LAN only. Use SSL for WAN.'}")
    print(f"  {C.CYAN}WebSocket{C.RESET} : {proto}://{SERVER_HOST}:{SERVER_PORT}")
    print(f"  {C.CYAN}HTTP/PWA {C.RESET} : {http_proto}://{SERVER_HOST}:{SERVER_PORT}")
    print()


def get_bucket(size: int) -> int:
    for b in BUCKETS:
        if size <= b:
            return b
    return BUCKETS[-1]


async def broadcast_user_list():
    online = list(connected_clients.keys())
    payload = json.dumps({"type": "user_list", "users": online})
    for username, client in list(connected_clients.items()):
        try:
            await client["ws"].send_str(payload)
        except Exception:
            pass


async def ws_handler(request):
    ws = web.WebSocketResponse()
    await ws.prepare(request)

    client_ip = request.remote or "unknown"
    username = None

    # Detect WAN connections (non-RFC1918 IPs)
    is_wan = not (
        client_ip.startswith("192.168.") or
        client_ip.startswith("10.") or
        client_ip.startswith("172.") or
        client_ip == "127.0.0.1"
    )
    
    if is_wan:
        traffic_stats["wan_connections"] += 1
    
    log_connect(client_ip, is_wan)

    try:
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT:
                raw_message = msg.data
                raw_size = len(raw_message.encode("utf-8"))
                data = json.loads(raw_message)
                msg_type = data.get("type", "")

                if msg_type == "auth":
                    token = data.get("token", "")
                    uname = sessions.get(token)
                    if not uname:
                        await ws.send_str(json.dumps({"type": "error", "message": "Invalid session."}))
                        continue
                    if uname in connected_clients:
                        await ws.send_str(json.dumps({"type": "error", "message": f"'{uname}' already connected."}))
                        continue
                    username = uname
                    connected_clients[username] = {"ws": ws, "ip": client_ip, "wan": is_wan}
                    
                    bucket = get_bucket(raw_size)
                    log_auth(username, client_ip, bucket, is_wan)
                    
                    await ws.send_str(json.dumps({"type": "authenticated", "username": username}))
                    await broadcast_user_list()

                elif msg_type == "dh-public":
                    if not username:
                        continue
                    to_user = data.get("to", "")
                    public_key = data.get("publicKey", {})
                    bucket = get_bucket(raw_size)
                    
                    log_key_exchange(username, client_ip, to_user, bucket)
                    
                    if to_user in connected_clients:
                        try:
                            await connected_clients[to_user]["ws"].send_str(json.dumps({
                                "type": "dh-public", "from": username, "publicKey": public_key,
                            }))
                        except Exception as e:
                            log("ERROR", f"Failed to send dh-public to {to_user}: {e}")
                            await ws.send_str(json.dumps({"type": "dh-error", "message": f"Failed to reach {to_user}."}))
                    else:
                        # Notify sender that target is offline
                        await ws.send_str(json.dumps({
                            "type": "dh-error", "message": f"User '{to_user}' is offline. Cannot exchange keys."
                        }))

                elif msg_type == "secure-message":
                    if not username:
                        continue
                    to_user = data.get("to", "")
                    encrypted_content = data.get("encryptedContent", "")
                    iv = data.get("iv", "")
                    padded_size = data.get("paddedSize", raw_size)
                    bucket = get_bucket(padded_size)
                    dest_ip = connected_clients.get(to_user, {}).get("ip", "offline")
                    
                    traffic_stats["real"] += 1
                    traffic_stats["total_bytes"] += bucket
                    
                    log_real_msg(client_ip, dest_ip, bucket, traffic_stats["real"])
                    
                    store_message(username, to_user, encrypted_content, iv, bucket)
                    if to_user in connected_clients:
                        try:
                            await connected_clients[to_user]["ws"].send_str(json.dumps({
                                "type": "secure-message", "from": username,
                                "encryptedContent": encrypted_content, "iv": iv,
                            }))
                        except Exception as e:
                            log("ERROR", f"Failed to send message to {to_user}: {e}")

                elif msg_type == "dummy":
                    if not username:
                        continue
                    bucket = get_bucket(raw_size)
                    traffic_stats["dummy"] += 1
                    traffic_stats["total_bytes"] += bucket
                    
                    log_dummy(client_ip, bucket, traffic_stats["dummy"])

                elif msg_type == "typing":
                    if not username:
                        continue
                    to_user = data.get("to", "")
                    is_typing = data.get("typing", False)
                    if to_user in connected_clients:
                        await connected_clients[to_user]["ws"].send_str(json.dumps({
                            "type": "typing", "from": username, "typing": is_typing,
                        }))

            elif msg.type in (aiohttp.WSMsgType.ERROR, aiohttp.WSMsgType.CLOSE):
                break

    except Exception as e:
        log("ERROR", str(e))
    finally:
        if username and username in connected_clients:
            del connected_clients[username]
            log_disconnect(username, client_ip)
            await broadcast_user_list()
    
    return ws


# ── HTTP API + PWA File Server ────────────────────────────────────────────────
async def http_register(request):
    try:
        body = await request.json()
        username = body.get("username", "").strip()
        password = body.get("password", "")
        if not username or not password:
            return web.json_response({"ok": False, "error": "Username and password required"}, status=400)
        result = register_user(username, password)
        if result["ok"]:
            bucket = get_bucket(len(username) + len(password))
            intercept_log("REGISTRATION", request.remote, "SERVER", username, bucket, "OBFUSCATED AUTH:", f"[Padded Auth Payload] {bucket}B", C.MAGENTA)
        return web.json_response(result)
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def http_login(request):
    try:
        body = await request.json()
        username = body.get("username", "").strip()
        password = body.get("password", "")
        result = login_user(username, password)
        if result["ok"]:
            token = sec_mod.token_hex(24)
            sessions[token] = result["username"]
            bucket = get_bucket(len(username) + len(password))
            intercept_log("LOGIN", request.remote, "SERVER", result["username"], bucket, "OBFUSCATED AUTH:", f"[Padded Auth Payload] {bucket}B", C.MAGENTA)
            return web.json_response({"ok": True, "token": token, "username": result["username"]})
        return web.json_response(result, status=401)
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def http_history(request):
    """Return encrypted message history between the authenticated user and ?with=peer."""
    token = request.headers.get("Authorization", "")
    username = sessions.get(token)
    if not username:
        return web.json_response({"ok": False, "error": "Unauthorized"}, status=401)
    peer = request.rel_url.query.get("with", "").strip()
    if not peer:
        return web.json_response({"ok": False, "error": "Missing ?with= param"}, status=400)
    messages = get_messages(username, peer)
    return web.json_response(messages)


async def http_ping(request):
    return web.json_response({
        "ok": True, "phase": 4,
        "features": ["AES-256-GCM", "ECDH-P256", "padding", "dummy-traffic", "jitter", "PWA"],
        "stats": traffic_stats,
    })


async def http_stats(request):
    return web.json_response({"stats": traffic_stats})


async def serve_pwa(request):
    """Serve PWA frontend files."""
    path = request.match_info.get("path", "index.html") or "index.html"
    file_path = os.path.join(FRONTEND_DIR, path)
    if not os.path.exists(file_path) or not os.path.isfile(file_path):
        file_path = os.path.join(FRONTEND_DIR, "index.html")
    
    # Explicit Content-Type for PWA files
    if path.endswith("manifest.json"):
        return web.FileResponse(file_path, headers={"Content-Type": "application/manifest+json"})
    if path.endswith("sw.js"):
        return web.FileResponse(file_path, headers={"Content-Type": "application/javascript"})
        
    return web.FileResponse(file_path)


def make_http_app():
    @web.middleware
    async def cors_middleware(request, handler):
        if request.method == "OPTIONS":
            return web.Response(headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "Content-Type",
                "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            })
        response = await handler(request)
        response.headers["Access-Control-Allow-Origin"] = "*"
        # PWA headers
        response.headers["Service-Worker-Allowed"] = "/"
        return response

    app = web.Application(middlewares=[cors_middleware])
    app.router.add_post("/api/register", http_register)
    app.router.add_post("/api/login", http_login)
    app.router.add_get("/api/ping", http_ping)
    app.router.add_get("/api/stats", http_stats)
    app.router.add_get("/api/history", http_history)  # Added history endpoint
    app.router.add_get("/ws", ws_handler)  # WebSocket on same port
    app.router.add_route("OPTIONS", "/{path_info:.*}", lambda r: web.Response())
    # Serve PWA files
    app.router.add_get("/", lambda r: serve_pwa(r))
    app.router.add_get("/{path:.*}", serve_pwa)
    return app


async def main(ssl_context=None):
    init_db()
    banner(ssl_context is not None)

    # Start Single HTTP/WS Server
    log("SERVER", f"Starting Single-Port Server on {SERVER_PORT} (HTTP + WS)...")

    http_app = make_http_app()
    runner = web.AppRunner(http_app)
    await runner.setup()
    site = web.TCPSite(runner, SERVER_HOST, SERVER_PORT, ssl_context=ssl_context)
    await site.start()
    
    log("SERVER", f"PWA + API + WebSocket ready at: http://{SERVER_HOST}:{SERVER_PORT}")
    if ssl_context:
        log("SERVER", f"SSL ENABLED: https://{SERVER_HOST}:{SERVER_PORT}")
    
    log("SERVER", "Ready. Press Ctrl+C to stop.")

    await asyncio.Future()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="SC Web App Phase 4 Server")
    parser.add_argument("--ssl", action="store_true", help="Enable SSL/TLS")
    parser.add_argument("--cert", default="cert.pem", help="SSL certificate file")
    parser.add_argument("--key", default="key.pem", help="SSL private key file")
    args = parser.parse_args()

    ssl_ctx = None
    if args.ssl:
        import ssl
        ssl_ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ssl_ctx.load_cert_chain(args.cert, args.key)
        log("SSL", f"SSL enabled with cert={args.cert}")

    try:
        asyncio.run(main(ssl_ctx))
    except KeyboardInterrupt:
        print("\n[SERVER] Shutting down.")
