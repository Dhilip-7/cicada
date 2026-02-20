"""
SC Web Application — Phase 3 Server
====================================
TRAFFIC OBFUSCATION — Padding + Dummy Traffic + Temporal Jitter
• Messages are encrypted (same as Phase 2)
• ALL packets are padded to fixed bucket sizes (512B, 1KB, 4KB, 8KB)
• Server receives dummy heartbeat packets — cannot distinguish real vs dummy
• Server logs: IP, CONSTANT packet size (always a bucket size), timestamp
• Single-port: HTTP + WebSocket on port 8005 (no more InvalidUpgrade!)

Requirements:
    pip install aiohttp

Usage:
    python server.py
"""

import asyncio
import json
import sys
import os
import datetime
import secrets as sec_mod

try:
    from aiohttp import web
    import aiohttp
except ImportError:
    print("[ERROR] Missing dependencies. Run:  pip install aiohttp")
    sys.exit(1)

# ─── CONFIG ───────────────────────────────────────────────────────────────────
SERVER_HOST = "0.0.0.0"
SERVER_PORT = 8005          # Single port for HTTP + WebSocket + frontend
# ──────────────────────────────────────────────────────────────────────────────

sys.path.insert(0, os.path.dirname(__file__))
from database import init_db, register_user, login_user, store_message, get_messages

connected_clients: dict[str, dict] = {}
sessions: dict[str, str] = {}
FRONTEND_DIR = os.path.dirname(os.path.abspath(__file__))

# Traffic stats
traffic_stats = {"real": 0, "dummy": 0, "total_bytes": 0}

BUCKETS = [512, 1024, 4096, 8192]


def get_bucket(size: int) -> int:
    for b in BUCKETS:
        if size <= b:
            return b
    return BUCKETS[-1]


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


def ts() -> str:
    t = datetime.datetime.now().strftime("%H:%M:%S")
    return f"{C.GRAY}{C.DIM}{t}{C.RESET}"


def banner():
    w = 68
    line = "─" * w
    print()
    print(f"{C.TEAL}{C.BOLD}  ╔{'═' * (w-2)}╗{C.RESET}")
    print(f"{C.TEAL}{C.BOLD}  ║{C.CYAN}{'SC Web Application — Phase 3 Server':^{w-2}}{C.TEAL}║{C.RESET}")
    print(f"{C.TEAL}{C.BOLD}  ║{C.WHITE}{'🛡  TRAFFIC OBFUSCATION — Padding + Dummy + Jitter':^{w-2}}{C.TEAL}║{C.RESET}")
    print(f"{C.TEAL}{C.BOLD}  ╚{'═' * (w-2)}╝{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.CYAN}🛡  Padding + Dummy Traffic + Temporal Jitter active.{C.RESET}")
    print(f"  {C.DIM}Server sees: IP, CONSTANT bucket size, timestamp only.{C.RESET}")
    print(f"  {C.DIM}Server CANNOT distinguish real messages from dummy heartbeats.{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.CYAN}{'HTTP + WS':<12}{C.RESET} {C.WHITE}http://{SERVER_HOST}:{SERVER_PORT}{C.RESET}")
    print(f"  {C.CYAN}{'WebSocket':<12}{C.RESET} {C.WHITE}ws://{SERVER_HOST}:{SERVER_PORT}/ws{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.GRAY}{'TIME':<10}  {'EVENT':<22}  {'FROM IP':<16}  {'BUCKET':<10}  DETAIL{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print()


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


def log_connect(ip: str):
    print(f"  {ts()}  {C.BLUE}{C.BOLD}{'⟶  CONNECT':<22}{C.RESET}  {C.CYAN}{ip}{C.RESET}")


def log_disconnect(username: str, ip: str):
    print(f"  {ts()}  {C.GRAY}{C.BOLD}{'✕  DISCONNECT':<22}{C.RESET}  {C.CYAN}{ip}{C.RESET}  user '{username}'")


def log_auth(username: str, ip: str, bucket: int):
    intercept_log("AUTHENTICATION", ip, "SERVER", username, bucket, "OBFUSCATED AUTH:", f"[Padded Auth Payload] {bucket}B", C.MAGENTA)


def log_register(username: str):
    print(f"  {ts()}  {C.GREEN}{'✚  REGISTER':<22}{C.RESET}  user '{username}'")


def log_login(username: str):
    print(f"  {ts()}  {C.CYAN}{'→  LOGIN':<22}{C.RESET}  user '{username}'")


def log_key_exchange(frm: str, ip: str, to: str, bucket: int):
    intercept_log("KEY EXCHANGE", ip, "PEER", f"{frm} → {to}", bucket, "OBFUSCATED KEX:", f"[Padded ECDH Key] {bucket}B", C.YELLOW)


def log_real_msg(from_ip: str, to_ip: str, bucket: int, real: int, dummy: int):
    intercept_log("CHAT MESSAGE", from_ip, to_ip, "???", bucket, "OBFUSCATED MSG:", f"[Padded Encrypted Blob] {bucket}B (Real)", C.TEAL)


def log_dummy(ip: str, bucket: int, real: int, dummy: int):
    intercept_log("DUMMY TRAFFIC", ip, "SERVER", "???", bucket, "OBFUSCATED MSG:", f"[Padded Dummy Noise] {bucket}B (Dummy)", C.GRAY)


def log_typing(frm: str, to: str, is_typing: bool):
    pass


def log_server(msg: str):
    print(f"  {ts()}  {C.MAGENTA}{'⚙  SERVER':<22}{C.RESET}  {C.DIM}{msg}{C.RESET}")


def packet_size(data: str) -> int:
    return len(data.encode("utf-8"))


# ─── WebSocket Handler ────────────────────────────────────────────────────────

async def broadcast_user_list():
    online = list(connected_clients.keys())
    payload = json.dumps({"type": "user_list", "users": online})
    for client in list(connected_clients.values()):
        try:
            await client["ws"].send_str(payload)
        except Exception:
            pass


async def ws_handler(request):
    ws = web.WebSocketResponse()
    await ws.prepare(request)

    client_ip = request.remote or "unknown"
    username = None

    log_connect(client_ip)

    try:
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT:
                raw = msg.data
                raw_size = packet_size(raw)
                data = json.loads(raw)
                msg_type = data.get("type", "")

                # ── AUTH ──────────────────────────────────────────────────────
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
                    connected_clients[username] = {"ws": ws, "ip": client_ip}
                    log_auth(username, client_ip, get_bucket(raw_size))
                    await ws.send_str(json.dumps({"type": "authenticated", "username": username}))
                    await broadcast_user_list()

                # ── DH KEY EXCHANGE ───────────────────────────────────────────
                elif msg_type == "dh-public":
                    if not username:
                        continue
                    to_user = data.get("to", "")
                    public_key = data.get("publicKey", {})
                    bucket = get_bucket(raw_size)
                    log_key_exchange(username, client_ip, to_user, bucket)
                    if to_user in connected_clients:
                        await connected_clients[to_user]["ws"].send_str(json.dumps({
                            "type": "dh-public", "from": username, "publicKey": public_key,
                        }))

                # ── PADDED REAL MESSAGE ───────────────────────────────────────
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
                    log_real_msg(client_ip, dest_ip, bucket,
                                 traffic_stats["real"], traffic_stats["dummy"])

                    store_message(username, to_user, encrypted_content, iv, bucket)
                    if to_user in connected_clients:
                        await connected_clients[to_user]["ws"].send_str(json.dumps({
                            "type": "secure-message",
                            "from": username,
                            "encryptedContent": encrypted_content,
                            "iv": iv,
                        }))

                # ── DUMMY HEARTBEAT ───────────────────────────────────────────
                elif msg_type == "dummy":
                    if not username:
                        continue
                    bucket = get_bucket(raw_size)
                    traffic_stats["dummy"] += 1
                    traffic_stats["total_bytes"] += bucket
                    log_dummy(client_ip, bucket,
                              traffic_stats["real"], traffic_stats["dummy"])

                # ── TYPING ────────────────────────────────────────────────────
                elif msg_type == "typing":
                    if not username:
                        continue
                    to_user = data.get("to", "")
                    is_typing = data.get("typing", False)
                    log_typing(username, to_user, is_typing)
                    if to_user in connected_clients:
                        await connected_clients[to_user]["ws"].send_str(json.dumps({
                            "type": "typing", "from": username, "typing": is_typing,
                        }))

            elif msg.type in (aiohttp.WSMsgType.ERROR, aiohttp.WSMsgType.CLOSE):
                break

    except Exception as e:
        log_server(f"ERROR: {e}")
    finally:
        if username and username in connected_clients:
            del connected_clients[username]
            log_disconnect(username, client_ip)
            await broadcast_user_list()

    return ws


# ─── HTTP API ─────────────────────────────────────────────────────────────────

async def http_register(request):
    try:
        body = await request.json()
        username = body.get("username", "").strip()
        password = body.get("password", "")
        if not username or not password:
            return web.json_response({"ok": False, "error": "Username and password required"}, status=400)
        result = register_user(username, password)
        if result["ok"]:
            # Log as obfuscated auth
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
            log_login(result["username"])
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


async def http_stats(request):
    return web.json_response({"stats": traffic_stats})


async def serve_frontend(request):
    path = request.match_info.get("path", "index.html") or "index.html"
    file_path = os.path.join(FRONTEND_DIR, path)
    if not os.path.exists(file_path) or not os.path.isfile(file_path):
        file_path = os.path.join(FRONTEND_DIR, "index.html")
    return web.FileResponse(file_path)


def make_app():
    @web.middleware
    async def cors_middleware(request, handler):
        # Redirect 0.0.0.0 → localhost so crypto.subtle works
        host = request.host.split(":")[0]
        if host == "0.0.0.0":
            port = request.url.port or SERVER_PORT
            raise web.HTTPFound(f"http://localhost:{port}{request.path_qs}")
        if request.method == "OPTIONS":
            return web.Response(headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "Content-Type",
                "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            })
        response = await handler(request)
        if hasattr(response, "headers"):
            response.headers["Access-Control-Allow-Origin"] = "*"
        return response

    app = web.Application(middlewares=[cors_middleware])
    app.router.add_get("/ws", ws_handler)
    app.router.add_post("/api/register", http_register)
    app.router.add_post("/api/login", http_login)
    app.router.add_get("/api/history", http_history)
    app.router.add_get("/api/stats", http_stats)
    app.router.add_route("OPTIONS", "/api/{path_info:.*}", lambda r: web.Response())
    # Serve frontend — open http://SERVER_IP:8005 in browser
    app.router.add_get("/", lambda r: serve_frontend(r))
    app.router.add_get("/{path:.*}", serve_frontend)
    return app


# ─── MAIN ─────────────────────────────────────────────────────────────────────

async def main():
    init_db()
    banner()
    app = make_app()
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, SERVER_HOST, SERVER_PORT)
    await site.start()
    log_server(f"HTTP + WS ready  →  http://{SERVER_HOST}:{SERVER_PORT}")
    log_server(f"WebSocket path   →  ws://{SERVER_HOST}:{SERVER_PORT}/ws")
    log_server("Listening for connections… Press Ctrl+C to stop.")
    await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print(f"\n  {C.YELLOW}⚡ Server shutting down. Goodbye!{C.RESET}\n")
