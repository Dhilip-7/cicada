"""
SC Web Application — Phase 1 Server
====================================
PLAIN TEXT CHAT — Educational Baseline
• Messages are sent and logged in PLAIN TEXT (no encryption)
• Server logs: username, source IP, destination IP, message content, timestamp, packet size
• This demonstrates the threat: anyone sniffing the network (Wireshark) can read everything

Requirements:
    pip install websockets aiohttp

Usage:
    python server.py

⚠️  CHANGE YOUR SERVER IP in the CONFIG section below before running!
"""

import asyncio
import json
import sys
import os
import datetime

# ─── Install check ────────────────────────────────────────────────────────────
try:
    import websockets
    from aiohttp import web
except ImportError:
    print("[ERROR] Missing dependencies. Run:  pip install websockets aiohttp")
    sys.exit(1)

# ─── CONFIG — CHANGE THIS ─────────────────────────────────────────────────────
SERVER_HOST = "0.0.0.0"       # Listen on all interfaces
SERVER_WS_PORT = 8001          # WebSocket port
SERVER_HTTP_PORT = 8000        # HTTP API port (register/user list)
# ──────────────────────────────────────────────────────────────────────────────

# Import our database helper
sys.path.insert(0, os.path.dirname(__file__))
from database import init_db, register_username, username_exists, get_all_users

# In-memory state
connected_clients: dict[str, dict] = {}   # username → {ws, ip}
typing_users: set[str] = set()


# ─── ANSI Colors ──────────────────────────────────────────────────────────────
class C:
    RESET   = "\033[0m"
    BOLD    = "\033[1m"
    DIM     = "\033[2m"
    # Foreground
    RED     = "\033[91m"
    GREEN   = "\033[92m"
    YELLOW  = "\033[93m"
    BLUE    = "\033[94m"
    MAGENTA = "\033[95m"
    CYAN    = "\033[96m"
    WHITE   = "\033[97m"
    GRAY    = "\033[90m"
    ORANGE  = "\033[38;5;208m"
    # Background
    BG_RED  = "\033[41m"
    BG_DARK = "\033[40m"


def ts() -> str:
    """Dimmed timestamp."""
    t = datetime.datetime.now().strftime("%H:%M:%S")
    return f"{C.GRAY}{C.DIM}{t}{C.RESET}"


def banner():
    w = 68
    line = "─" * w
    print()
    print(f"{C.RED}{C.BOLD}  ╔{'═' * (w-2)}╗{C.RESET}")
    print(f"{C.RED}{C.BOLD}  ║{C.YELLOW}{'SC Web Application — Phase 1 Server':^{w-2}}{C.RED}║{C.RESET}")
    print(f"{C.RED}{C.BOLD}  ║{C.WHITE}{'⚠  PLAIN TEXT MODE — NO ENCRYPTION':^{w-2}}{C.RED}║{C.RESET}")
    print(f"{C.RED}{C.BOLD}  ╚{'═' * (w-2)}╝{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.YELLOW}⚠  All messages are logged in PLAIN TEXT!{C.RESET}")
    print(f"  {C.DIM}This demonstrates the security threat of unencrypted chat.{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.CYAN}{'WebSocket':<12}{C.RESET} {C.WHITE}ws://{SERVER_HOST}:{SERVER_WS_PORT}{C.RESET}")
    print(f"  {C.CYAN}{'HTTP / UI':<12}{C.RESET} {C.WHITE}http://{SERVER_HOST}:{SERVER_HTTP_PORT}{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print(f"  {C.GRAY}{'TIME':<10}  {'EVENT':<18}  {'FROM IP':<16}  {'TO IP':<16}  {'SIZE':<8}  DETAIL{C.RESET}")
    print(f"  {C.GRAY}{line}{C.RESET}")
    print()


def intercept_log(packet_type: str, src_ip: str, dst_ip: str, username: str, size: int, content_label: str, content: str, content_color: str):
    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    sep = f"{C.MAGENTA}{'='*80}{C.RESET}"
    print(sep)
    print(f"{C.WHITE}{C.BOLD}[{ts}] PACKET INTERCEPTED{C.RESET}")
    print(f"{C.CYAN}{'Source IP:':<16} {C.WHITE}{src_ip}{C.RESET}")
    print(f"{C.CYAN}{'Destination IP:':<16} {C.WHITE}{dst_ip}{C.RESET}")
    print(f"{C.CYAN}{'Username:':<16} {C.WHITE}{username}{C.RESET}")
    print(f"{C.CYAN}{'Message Type:':<16} {C.WHITE}{packet_type}{C.RESET}")
    print(f"{C.CYAN}{'Packet Size:':<16} {C.WHITE}{size} bytes{C.RESET}")
    print(f"{C.YELLOW}{C.BOLD}⚠  {content_label}{C.RESET}")
    print(f"  {content_color}\"{content}\"{C.RESET}")
    print(sep)
    print()


def log_connect(ip: str):
    print(f"  {ts()}  {C.BLUE}{C.BOLD}{'⟶  CONNECT':<18}{C.RESET}  {C.CYAN}{ip}{C.RESET}")


def log_disconnect(username: str, ip: str):
    print(f"  {ts()}  {C.GRAY}{C.BOLD}{'✕  DISCONNECT':<18}{C.RESET}  {C.CYAN}{ip}{C.RESET}  user '{username}'")


def log_join(username: str, ip: str, size: int):
    intercept_log("JOIN", ip, "SERVER", username, size, "PLAIN TEXT CONTENT:", f"User '{username}' joined", C.RED)


def log_message(frm: str, from_ip: str, to: str, to_ip: str, size: int, content: str):
    intercept_log("CHAT MESSAGE", from_ip, to_ip, f"{frm} → {to}", size, "PLAIN TEXT CONTENT:", content, C.RED)


def log_typing(frm: str, to: str, is_typing: bool):
    pass  # Reduce noise, or log minimal


def log_server(msg: str):
    print(f"  {ts()}  {C.MAGENTA}{'⚙  SERVER':<18}{C.RESET}  {C.DIM}{msg}{C.RESET}")


def packet_size(data: str) -> int:
    return len(data.encode("utf-8"))




async def broadcast_user_list():
    """Send updated online user list to all connected clients."""
    online = [{"username": u, "ip": connected_clients[u]["ip"]} for u in connected_clients]
    payload = json.dumps({"type": "user_list", "users": online})
    for username, client in list(connected_clients.items()):
        try:
            await client["ws"].send(payload)
        except Exception:
            pass


async def ws_handler(websocket):
    """Handle a single WebSocket client connection."""
    client_ip = websocket.remote_address[0] if websocket.remote_address else "unknown"
    username = None

    log_connect(client_ip)

    try:
        async for raw_message in websocket:
            size = packet_size(raw_message)
            data = json.loads(raw_message)
            msg_type = data.get("type", "")

            # ── JOIN ──────────────────────────────────────────────────────────
            if msg_type == "join":
                requested_name = data.get("username", "").strip()
                if not requested_name:
                    await websocket.send(json.dumps({"type": "error", "message": "Username cannot be empty."}))
                    continue

                if requested_name in connected_clients:
                    await websocket.send(json.dumps({"type": "error", "message": f"'{requested_name}' is already online. Choose another name."}))
                    continue

                # Register in DB if new
                if not username_exists(requested_name):
                    register_username(requested_name)

                username = requested_name
                connected_clients[username] = {"ws": websocket, "ip": client_ip}

                log_join(username, client_ip, size)

                await websocket.send(json.dumps({"type": "joined", "username": username}))
                await broadcast_user_list()

            # ── MESSAGE ───────────────────────────────────────────────────────
            elif msg_type == "message":
                if not username:
                    continue
                to_user = data.get("to", "")
                message_text = data.get("message", "")

                dest_ip = connected_clients.get(to_user, {}).get("ip", "offline")

                # ⚠️  PHASE 1: Log EVERYTHING in plain text — this is the threat!
                log_message(username, client_ip, to_user, dest_ip, size, message_text)

                # Deliver to recipient
                if to_user in connected_clients:
                    payload = json.dumps({
                        "type": "message",
                        "from": username,
                        "message": message_text,
                        "timestamp": datetime.datetime.now().strftime("%H:%M:%S"),
                    })
                    await connected_clients[to_user]["ws"].send(payload)
                else:
                    await websocket.send(json.dumps({
                        "type": "error",
                        "message": f"'{to_user}' is not online."
                    }))

            # ── TYPING ────────────────────────────────────────────────────────
            elif msg_type == "typing":
                if not username:
                    continue
                to_user = data.get("to", "")
                is_typing = data.get("typing", False)
                log_typing(username, to_user, is_typing)
                if to_user in connected_clients:
                    await connected_clients[to_user]["ws"].send(json.dumps({
                        "type": "typing",
                        "from": username,
                        "typing": is_typing,
                    }))

    except websockets.exceptions.ConnectionClosed:
        pass
    except Exception as e:
        log_server(f"ERROR: {e}")
    finally:
        if username and username in connected_clients:
            del connected_clients[username]
            log_disconnect(username, client_ip)
            await broadcast_user_list()


# ── HTTP API ──────────────────────────────────────────────────────────────────

async def http_users(request):
    """Return list of all registered users from DB."""
    users = get_all_users()
    return web.json_response({"users": users})


async def http_register(request):
    """Register a username via HTTP POST."""
    try:
        body = await request.json()
        username = body.get("username", "").strip()
        if not username:
            return web.json_response({"ok": False, "error": "Username required"}, status=400)
        result = register_username(username)
        if result["ok"]:
            # Log registration as an intercepted packet
            intercept_log("REGISTRATION", request.remote, "SERVER", username, len(username), "PLAIN TEXT CONTENT:", f"User '{username}' registered", C.RED)
        return web.json_response(result)
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def http_online(request):
    """Return currently online users."""
    online = [{"username": u, "ip": connected_clients[u]["ip"]} for u in connected_clients]
    return web.json_response({"online": online})


FRONTEND_DIR = os.path.dirname(__file__)


async def serve_frontend(request):
    """Serve the frontend HTML/CSS/JS files."""
    path = request.match_info.get("path", "index.html") or "index.html"
    file_path = os.path.join(FRONTEND_DIR, path)
    if not os.path.exists(file_path) or not os.path.isfile(file_path):
        file_path = os.path.join(FRONTEND_DIR, "index.html")
    return web.FileResponse(file_path)


def make_http_app():
    @web.middleware
    async def cors_middleware(request, handler):
        response = await handler(request)
        response.headers["Access-Control-Allow-Origin"] = "*"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        return response

    app = web.Application(middlewares=[cors_middleware])
    app.router.add_get("/api/users", http_users)
    app.router.add_post("/api/register", http_register)
    app.router.add_get("/api/online", http_online)
    # Serve frontend files — open http://SERVER_IP:8000 in browser
    app.router.add_get("/", lambda r: serve_frontend(r))
    app.router.add_get("/{path:.*}", serve_frontend)
    return app


# ── MAIN ──────────────────────────────────────────────────────────────────────

async def ws_process_request(connection, request):
    """
    Custom handler to intercept non-WebSocket requests (like opening port 8001 in browser)
    and return a friendly error page instead of crashing/logging a traceback.
    """
    try:
        # Check if the 'Connection' header contains 'Upgrade'
        # Modern browsers send "Connection: keep-alive, Upgrade" for WS
        # Standard HTTP sends "Connection: keep-alive"
        headers = request.headers
        connection_val = headers.get("Connection", "").lower()
        
        if "upgrade" not in connection_val:
            # Not a WebSocket handshake → Return friendly HTML
            html = (
                "<html><body>"
                "<h1>Wrong Port (8001)</h1>"
                "<p>This is the <b>WebSocket</b> port.</p>"
                "<p>Please open the <b>Main App</b> at: <a href='http://localhost:8000'>http://localhost:8000</a></p>"
                "</body></html>"
            ).encode("utf-8")
            
            return (
                200,
                [
                    ("Content-Type", "text/html"),
                    ("Content-Length", str(len(html)))
                ],
                html
            )
    except Exception:
        # If anything goes wrong, let websockets handle it normally
        pass

    # Return None to let websockets continue with standard handshake
    return None


async def main():
    init_db()
    banner()

    # Start WebSocket server
    # Added process_request to handle HTTP visits gracefully
    ws_server = await websockets.serve(
        ws_handler, 
        SERVER_HOST, 
        SERVER_WS_PORT, 
        process_request=ws_process_request
    )
    log_server(f"WebSocket ready  →  ws://{SERVER_HOST}:{SERVER_WS_PORT}")

    # Start HTTP server
    http_app = make_http_app()
    runner = web.AppRunner(http_app)
    await runner.setup()
    site = web.TCPSite(runner, SERVER_HOST, SERVER_HTTP_PORT)
    await site.start()
    log_server(f"HTTP / UI ready  →  http://{SERVER_HOST}:{SERVER_HTTP_PORT}")
    log_server("Listening for connections… Press Ctrl+C to stop.")
    await asyncio.Future()  # Run forever


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print(f"\n  {C.YELLOW}⚡ Server shutting down. Goodbye!{C.RESET}\n")
