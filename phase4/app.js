/**
 * SC Web Application — Phase 4 Client
 * =====================================
 * ANDROID PWA + WAN DEPLOYMENT
 * All security layers active:
 *   ✅ ECDH P-256 key exchange
 *   ✅ AES-256-GCM encryption
 *   ✅ Packet padding (512B/1KB/4KB/8KB buckets)
 *   ✅ Heartbeat dummy traffic (every 5–10s)
 *   ✅ Timing jitter (100–1000ms)
 *   ✅ PWA service worker registration
 *   ✅ Android install prompt
 *
 * ⚠️  CHANGE SERVER_IP BELOW to your server's IP or domain!
 *     For WAN: use your public IP or domain name.
 *     For LAN: use your local IP (e.g. 192.168.1.x)
 */

// ─── CONFIG ───────────────────────────────────────────────────────────────────
// Auto-detects host/protocol for easy LAN/WAN/ngrok usage
const PROTOCOL = window.location.protocol === "https:" ? "wss" : "ws";
const HOST = window.location.host; // includes port
const WS_URL = `${PROTOCOL}://${HOST}/ws`;
const HTTP_URL = ""; // Relative API calls work automatically
// ──────────────────────────────────────────────────────────────────────────────

// ── PWA Registration ──────────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js").then(
            (reg) => console.log("[PWA] Service worker registered:", reg.scope),
            (err) => console.warn("[PWA] Service worker failed:", err)
        );
    });
}

// ── Android Install Prompt ────────────────────────────────────────────────────
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const prompt = document.getElementById("install-prompt");
    if (prompt) prompt.style.display = "block";
});

document.getElementById("install-btn")?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    console.log("[PWA] Install outcome:", outcome);
    deferredInstallPrompt = null;
    document.getElementById("install-prompt").style.display = "none";
});

// ── Padding Buckets ───────────────────────────────────────────────────────────
const BUCKETS = [512, 1024, 4096, 8192];

function getBucket(size) {
    for (const b of BUCKETS) { if (size <= b) return b; }
    return BUCKETS[BUCKETS.length - 1];
}

function padPayload(jsonStr) {
    const size = new TextEncoder().encode(jsonStr).length;
    const bucket = getBucket(size);
    const obj = JSON.parse(jsonStr);
    obj._pad = "X".repeat(bucket - size);
    obj._paddedSize = bucket;
    return { padded: JSON.stringify(obj), bucket };
}

// ── State ─────────────────────────────────────────────────────────────────────
let ws = null;
let myUsername = null;
let sessionToken = null;
let selectedUser = null;
let typingTimer = null;
let isTyping = false;
let heartbeatInterval = null;

const cryptoState = {};
const conversations = {};
const unreadCounts = {};
const lastMessages = {};

// ── DOM refs ──────────────────────────────────────────────────────────────────
const authScreen = document.getElementById("auth-screen");
const chatScreen = document.getElementById("chat-screen");
const authStatus = document.getElementById("auth-status");
const connDot = document.getElementById("conn-dot");
const connText = document.getElementById("conn-text");
const myAvatar = document.getElementById("my-avatar");
const myUsernameEl = document.getElementById("my-username");
const userList = document.getElementById("user-list");
const userSearch = document.getElementById("user-search");
const logoutBtn = document.getElementById("logout-btn");
const noChat = document.getElementById("no-chat");
const activeChat = document.getElementById("active-chat");
const chatAvatar = document.getElementById("chat-avatar");
const chatUsername = document.getElementById("chat-username");
const chatStatus = document.getElementById("chat-status");
const chatMessages = document.getElementById("chat-messages");
const messageInput = document.getElementById("message-input");
const sendBtn = document.getElementById("send-btn");
const keyBadge = document.getElementById("key-status-badge");
const keyToast = document.getElementById("key-toast");
const mobileBack = document.getElementById("mobile-back");
const sidebar = document.getElementById("sidebar");
const chatPanel = document.getElementById("chat-panel");

// ── Auth Tab ──────────────────────────────────────────────────────────────────
function switchTab(tab) {
    document.getElementById("tab-login").classList.toggle("active", tab === "login");
    document.getElementById("tab-register").classList.toggle("active", tab === "register");
    document.getElementById("form-login").style.display = tab === "login" ? "flex" : "none";
    document.getElementById("form-register").style.display = tab === "register" ? "flex" : "none";
    authStatus.textContent = "";
}

// ── HTTP ──────────────────────────────────────────────────────────────────────
async function apiPost(path, body) {
    const res = await fetch(`${HTTP_URL}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    return res.json();
}

// ── Auth ──────────────────────────────────────────────────────────────────────
async function handleRegister() {
    const username = document.getElementById("reg-username").value.trim();
    const password = document.getElementById("reg-password").value;
    const confirm = document.getElementById("reg-confirm").value;
    if (!username || !password) { showAuthStatus("Fill in all fields."); return; }
    if (password !== confirm) { showAuthStatus("Passwords do not match."); return; }
    showAuthStatus("Creating account...", "#7c3aed");
    const result = await apiPost("/api/register", { username, password });
    if (result.ok) {
        showAuthStatus("Account created! Please sign in.", "#34d399");
        switchTab("login");
        document.getElementById("login-username").value = username;
    } else {
        showAuthStatus("⚠️ " + result.error);
    }
}

async function handleLogin() {
    const username = document.getElementById("login-username").value.trim();
    const password = document.getElementById("login-password").value;
    if (!username || !password) { showAuthStatus("Enter username and password."); return; }

    // Check for Web Crypto API support (requires Secure Context: HTTPS or localhost)
    if (!window.crypto || !window.crypto.subtle) {
        showAuthStatus("⚠️ E2E Encryption requires HTTPS!", "#ef4444");
        alert("SECURITY ERROR:\n\nThis app uses the Web Crypto API, which browsers ONLY allow in Secure Contexts (HTTPS or localhost).\n\nSince you are on HTTP (" + window.location.protocol + "), encryption is disabled.\n\nPLEASE USE HTTPS (e.g. ngrok) OR LOCALHOST.");
        return;
    }

    showAuthStatus("Signing in...", "#7c3aed");
    const result = await apiPost("/api/login", { username, password });
    if (result.ok) {
        sessionToken = result.token;
        myUsername = result.username;
        myAvatar.textContent = getInitials(myUsername);
        myUsernameEl.textContent = myUsername;
        authScreen.classList.remove("active");
        authScreen.style.display = "none";
        chatScreen.classList.add("active");
        chatScreen.style.display = "flex";
        connectWebSocket();
    } else {
        showAuthStatus("⚠️ " + result.error);
    }
}

function showAuthStatus(msg, color = "#f59e0b") {
    authStatus.textContent = msg;
    authStatus.style.color = color;
}

function setConnStatus(online) {
    connDot.className = "conn-dot " + (online ? "online" : "offline");
    connText.textContent = online ? "Connected to server" : "Not connected";
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connectWebSocket() {
    setConnStatus(false);
    ws = new WebSocket(WS_URL);
    ws.onopen = () => {
        setConnStatus(true);
        ws.send(JSON.stringify({ type: "auth", token: sessionToken }));
        startHeartbeat();
    };
    ws.onmessage = (event) => handleWsMessage(JSON.parse(event.data));
    ws.onerror = () => { setConnStatus(false); console.error("WebSocket error"); };
    ws.onclose = () => { setConnStatus(false); stopHeartbeat(); };
}

async function handleWsMessage(data) {
    switch (data.type) {
        case "authenticated": break;
        case "user_list": renderUserList(data.users); break;
        case "dh-public": await handleDhPublic(data); break;
        case "dh-error":
            showToast("❌ " + data.message);
            updateKeyBadge(false);
            if (cryptoState[selectedUser]) cryptoState[selectedUser].sentPublic = false;
            break;
        case "secure-message": await handleIncomingMessage(data); break;
        case "typing": handleTypingIndicator(data); break;
    }
}

// ── Heartbeat ─────────────────────────────────────────────────────────────────
function startHeartbeat() {
    stopHeartbeat();
    function sendDummy() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const dummy = { type: "dummy", noise: generateNoise(380) };
        const { padded } = padPayload(JSON.stringify(dummy));
        ws.send(padded);
        heartbeatInterval = setTimeout(sendDummy, 5000 + Math.random() * 5000);
    }
    heartbeatInterval = setTimeout(sendDummy, 5000 + Math.random() * 5000);
}

function stopHeartbeat() {
    if (heartbeatInterval) { clearTimeout(heartbeatInterval); heartbeatInterval = null; }
}

function generateNoise(length) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let result = "";
    for (let i = 0; i < length; i++) result += chars[Math.floor(Math.random() * chars.length)];
    return result;
}

// ── ECDH ──────────────────────────────────────────────────────────────────────
const KEY_STORAGE_PREFIX = "sc_phase4_key_";

async function ensureCryptoState(username) {
    if (!cryptoState[username]) cryptoState[username] = { keyPair: null, sharedKey: null, sentPublic: false };
    const state = cryptoState[username];

    // 1. Try to use our persistent static keypair for everyone (if it exists)
    if (!state.keyPair) {
        // Try loading from localStorage
        const stored = localStorage.getItem(KEY_STORAGE_PREFIX + myUsername);
        if (stored) {
            try {
                const jwk = JSON.parse(stored);
                const privateKey = await crypto.subtle.importKey(
                    "jwk", jwk.privateKey, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]
                );
                const publicKey = await crypto.subtle.importKey(
                    "jwk", jwk.publicKey, { name: "ECDH", namedCurve: "P-256" }, true, []
                );
                state.keyPair = { privateKey, publicKey };
            } catch (e) {
                console.error("[CRYPTO] Failed to load stored key, generating new:", e);
            }
        }

        // If still no key, generate and save
        if (!state.keyPair) {
            state.keyPair = await crypto.subtle.generateKey(
                { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]
            );
            const pub = await crypto.subtle.exportKey("jwk", state.keyPair.publicKey);
            const priv = await crypto.subtle.exportKey("jwk", state.keyPair.privateKey);
            localStorage.setItem(KEY_STORAGE_PREFIX + myUsername, JSON.stringify({ publicKey: pub, privateKey: priv }));
        }
    }
    return state;
}

async function sendPublicKey(toUser) {
    const state = await ensureCryptoState(toUser);
    if (state.sentPublic) return;
    const exported = await crypto.subtle.exportKey("jwk", state.keyPair.publicKey);
    const payload = JSON.stringify({ type: "dh-public", to: toUser, publicKey: exported });
    const { padded, bucket } = padPayload(payload);
    ws.send(padded);
    state.sentPublic = true;
    state.lastSentTime = Date.now();
    showToast(`🔑 Sent ECDH key to ${toUser} (${bucket}B bucket)`);
}

async function handleDhPublic(data) {
    try {
        const { from, publicKey: jwk } = data;
        const state = await ensureCryptoState(from);
        const theirPublic = await crypto.subtle.importKey(
            "jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, []
        );
        state.sharedKey = await crypto.subtle.deriveKey(
            { name: "ECDH", public: theirPublic },
            state.keyPair.privateKey,
            { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
        );
        showToast(`🔒 Secure channel established with ${from}`);
        if (selectedUser === from) updateKeyBadge(true);

        // Anti-Deadlock: If receiving a key, ensure we send ours back.
        // We use a timestamp threshold to prevent infinite loops (A->B->A->B).
        // If we sent our key more than 5 seconds ago, assume this is a new session/reload from peer.
        const now = Date.now();
        if (!state.lastSentTime || (now - state.lastSentTime > 5000)) {
            state.sentPublic = false; // Force resend
        }

        if (!state.sentPublic) await sendPublicKey(from);

        if (state.pendingMessages) {
            for (const msg of state.pendingMessages) await decryptAndDisplay(msg);
            state.pendingMessages = [];
        }
    } catch (e) {
        console.error("Key Exchange Error:", e);
        showToast("❌ Key Exchange Error: " + e.message);
    }
}

// ── Encryption ────────────────────────────────────────────────────────────────
function bufToB64(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))); }
function b64ToBuf(b64) { return Uint8Array.from(atob(b64), c => c.charCodeAt(0)); }

async function encryptMessage(text, sharedKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(text);
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sharedKey, encoded);
    return { encryptedContent: bufToB64(cipherBuf), iv: bufToB64(iv) };
}

async function decryptMessage(encryptedContent, ivB64, sharedKey) {
    const iv = b64ToBuf(ivB64);
    const cipherBytes = b64ToBuf(encryptedContent);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, sharedKey, cipherBytes);
    return new TextDecoder().decode(plainBuf);
}

// ── Send Message ──────────────────────────────────────────────────────────────
async function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || !selectedUser || !ws) return;
    const state = cryptoState[selectedUser];
    if (!state?.sharedKey) { showToast("⏳ Waiting for key exchange..."); return; }

    const { encryptedContent, iv } = await encryptMessage(text, state.sharedKey);
    pushMessage(selectedUser, { from: myUsername, text, ts: Date.now() });
    messageInput.value = "";
    messageInput.style.height = "auto";
    stopTyping();

    // Jitter
    const jitter = Math.round(100 + Math.random() * 900);
    showToast(`⏱️ Jitter: ${jitter}ms`);
    await new Promise(resolve => setTimeout(resolve, jitter));

    const payload = JSON.stringify({ type: "secure-message", to: selectedUser, encryptedContent, iv });
    const { padded } = padPayload(payload);
    ws.send(padded);
}

// ── Receive ───────────────────────────────────────────────────────────────────
async function handleIncomingMessage(data) {
    const { from, encryptedContent, iv } = data;
    const state = cryptoState[from];
    if (!state?.sharedKey) {
        if (!cryptoState[from]) cryptoState[from] = {};
        if (!cryptoState[from].pendingMessages) cryptoState[from].pendingMessages = [];
        cryptoState[from].pendingMessages.push(data);
        await sendPublicKey(from);
        return;
    }
    await decryptAndDisplay({ from, encryptedContent, iv });
}

async function decryptAndDisplay({ from, encryptedContent, iv }) {
    const state = cryptoState[from];
    try {
        const text = await decryptMessage(encryptedContent, iv, state.sharedKey);
        pushMessage(from, { from, text, ts: Date.now() });
        removeTypingIndicator(from);
    } catch (e) { console.error("Decryption failed:", e); }
}

// ── Rendering ─────────────────────────────────────────────────────────────────
function pushMessage(peer, msg) {
    if (!conversations[peer]) conversations[peer] = [];
    conversations[peer].push(msg);
    if (selectedUser === peer || msg.from === myUsername) appendBubble(msg);
}

function appendBubble(msg) {
    const isSent = msg.from === myUsername;
    const wrap = document.createElement("div");
    wrap.className = `bubble-wrap ${isSent ? "sent" : "received"}`;
    const bucket = getBucket(new TextEncoder().encode(msg.text).length + 200);
    wrap.innerHTML = `
    <div class="bubble">${escapeHtml(msg.text)}</div>
    <div class="bubble-meta">
      ${isSent ? "You" : msg.from} · ${formatTime(msg.ts)}
      <span class="enc-badge">🔒 AES-256-GCM</span>
      <span class="pad-badge">📦 ${bucket >= 1024 ? bucket / 1024 + "KB" : bucket + "B"}</span>
      ${isSent ? '<span style="color:#c4b5fd">✓✓</span>' : ""}
    </div>
  `;
    chatMessages.appendChild(wrap);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function renderMessages() {
    chatMessages.innerHTML = "";
    (conversations[selectedUser] || []).forEach(appendBubble);
}

// ── User List ─────────────────────────────────────────────────────────────────
let onlineUsers = [];

function renderUserList(users) {
    onlineUsers = users.filter(u => u !== myUsername);
    applyFilter();
}

function applyFilter() {
    const q = userSearch.value.toLowerCase().trim();
    const filtered = onlineUsers.filter(u => u.toLowerCase().includes(q));
    userList.innerHTML = "";
    if (!filtered.length) { userList.innerHTML = `<p class="empty-state">No other users online</p>`; return; }
    filtered.forEach(u => {
        const item = document.createElement("div");
        item.className = "user-item" + (u === selectedUser ? " active" : "");
        item.innerHTML = `
      <div class="avatar">${getInitials(u)}</div>
      <div class="user-item-info">
        <strong>${u}</strong>
        <small>🟢 Online · 🌐 WAN</small>
      </div>
      <div class="user-status-dot"></div>
    `;
        item.addEventListener("click", () => openChat(u));
        userList.appendChild(item);
    });
}

userSearch.addEventListener("input", applyFilter);

// ── Open Chat ─────────────────────────────────────────────────────────────────
async function openChat(username) {
    selectedUser = username;
    chatAvatar.textContent = getInitials(username);
    chatUsername.textContent = username;
    chatStatus.textContent = "🟢 Online · 🌐 WAN";
    noChat.style.display = "none";
    activeChat.style.display = "flex";
    activeChat.classList.add("visible");
    sidebar.classList.add("hidden");
    chatPanel.classList.add("visible");
    mobileBack.style.display = "block";
    updateKeyBadge(cryptoState[username]?.sharedKey != null);
    renderMessages();
    messageInput.focus();
    await sendPublicKey(username);
    applyFilter();
}

function updateKeyBadge(ready) {
    keyBadge.textContent = ready ? "🔒 Encrypted" : "🔑 Exchanging...";
    keyBadge.className = "key-badge " + (ready ? "ready" : "pending");
}

// ── Typing ────────────────────────────────────────────────────────────────────
function handleTypingIndicator(data) {
    if (data.from !== selectedUser) return;
    data.typing ? showTypingIndicator(data.from) : removeTypingIndicator(data.from);
}

function showTypingIndicator(username) {
    removeTypingIndicator(username);
    const el = document.createElement("div");
    el.className = "typing-indicator";
    el.id = `typing-${username}`;
    el.innerHTML = `
    <div class="avatar" style="width:28px;height:28px;font-size:0.7rem">${getInitials(username)}</div>
    <div class="typing-dots"><span></span><span></span><span></span></div>
  `;
    chatMessages.appendChild(el);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function removeTypingIndicator(username) { document.getElementById(`typing-${username}`)?.remove(); }

function startTyping() {
    if (!isTyping && selectedUser && ws) { isTyping = true; ws.send(JSON.stringify({ type: "typing", to: selectedUser, typing: true })); }
    clearTimeout(typingTimer);
    typingTimer = setTimeout(stopTyping, 2000);
}

function stopTyping() {
    if (isTyping && selectedUser && ws) { isTyping = false; ws.send(JSON.stringify({ type: "typing", to: selectedUser, typing: false })); }
    clearTimeout(typingTimer);
}

// ── Toast ─────────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg) {
    keyToast.textContent = msg;
    keyToast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => keyToast.classList.add("hidden"), 3000);
}

// ── Events ────────────────────────────────────────────────────────────────────
sendBtn.addEventListener("click", sendMessage);
messageInput.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
messageInput.addEventListener("input", () => {
    messageInput.style.height = "auto";
    messageInput.style.height = Math.min(messageInput.scrollHeight, 120) + "px";
    startTyping();
});
logoutBtn.addEventListener("click", () => { stopHeartbeat(); if (ws) ws.close(); location.reload(); });
mobileBack.addEventListener("click", () => {
    sidebar.classList.remove("hidden");
    chatPanel.classList.remove("visible");
    mobileBack.style.display = "none";
    selectedUser = null;
    noChat.style.display = "flex";
    activeChat.style.display = "none";
    activeChat.classList.remove("visible");
});
document.getElementById("login-password").addEventListener("keydown", e => { if (e.key === "Enter") handleLogin(); });
document.getElementById("reg-confirm").addEventListener("keydown", e => { if (e.key === "Enter") handleRegister(); });

// ── History Helper Vars ──
// (Declared at top of file)

// Load and decrypt message history for a peer after key exchange
async function loadHistory(peer, sharedKey) {
    if (!sessionToken) return;
    try {
        const res = await fetch(`${HTTP_URL}/api/history?with=${encodeURIComponent(peer)}`, {
            headers: { "Authorization": sessionToken }
        });
        if (!res.ok) return;
        const rows = await res.json();
        if (!rows.length) return;

        // Only load if we don't already have history (avoid duplicates on reconnect)
        if (conversations[peer] && conversations[peer].length > 0) return;

        console.log(`[HISTORY] Decrypting ${rows.length} messages with ${peer}`);
        for (const row of rows) {
            try {
                const text = await decryptMessage(row.encrypted_content, row.iv, sharedKey);
                const msg = {
                    from: row.from_user,
                    text,
                    ts: new Date(row.timestamp + "Z").getTime(),
                };
                if (!conversations[peer]) conversations[peer] = [];
                conversations[peer].push(msg);
                lastMessages[peer] = { text: msg.text, ts: msg.ts, from: msg.from };
            } catch (e) {
                console.warn(`[HISTORY] Failed to decrypt a message from ${peer}:`, e);
            }
        }
        applyFilter();
        if (selectedUser === peer) renderMessages();
    } catch (e) {
        console.error("[HISTORY] Failed to load history:", e);
    }
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function getInitials(name) { return name.slice(0, 2).toUpperCase(); }
function formatTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
function escapeHtml(text) { const d = document.createElement("div"); d.appendChild(document.createTextNode(text)); return d.innerHTML; }
