/**
 * SC Web Application — Phase 3 Client
 * =====================================
 * TRAFFIC OBFUSCATION — Padding + Dummy Heartbeat + Timing Jitter
 *
 * Defense Layers:
 *   1. PADDING: Messages padded to fixed bucket sizes (512B, 1KB, 4KB, 8KB)
 *      → Attacker cannot guess message length from packet size
 *   2. DUMMY TRAFFIC: Heartbeat packets sent every 5–10 seconds
 *      → Constant stream; attacker cannot detect when you're chatting
 *   3. JITTER: Random 100–1000ms delay before sending real messages
 *      → Attacker cannot correlate send time to real-world events
 *
 * ⚠️  CHANGE SERVER_IP BELOW!
 */

// ─── CONFIG ───────────────────────────────────────────────────────────────────
// Single port for HTTP + WebSocket — no more port confusion!
const SERVER_IP = window.location.hostname || "localhost";
const SERVER_PORT = window.location.port || 8005;
const WS_URL = `ws://${SERVER_IP}:${SERVER_PORT}/ws`;
const HTTP_URL = `http://${SERVER_IP}:${SERVER_PORT}`;
// ──────────────────────────────────────────────────────────────────────────────

// ── Padding Buckets ───────────────────────────────────────────────────────────
const BUCKETS = [512, 1024, 4096, 8192]; // bytes

function getBucket(size) {
    for (const b of BUCKETS) {
        if (size <= b) return b;
    }
    return BUCKETS[BUCKETS.length - 1];
}

function padPayload(jsonStr) {
    const size = new TextEncoder().encode(jsonStr).length;
    const bucket = getBucket(size);
    const padding = "X".repeat(bucket - size);
    const padded = JSON.parse(jsonStr);
    padded._pad = padding;
    padded._paddedSize = bucket;
    return { padded: JSON.stringify(padded), bucket };
}

// ── Jitter ────────────────────────────────────────────────────────────────────
function jitterDelay() {
    return new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 900));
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
// Per-user message history: { username: [{from, text, ts}] }
const conversations = {};
// Per-user unread count
const unreadCounts = {};
// Per-user last message preview: { text, ts, from }
const lastMessages = {};
// Encrypted history pending decryption
const pendingHistory = {};

// Stats
let statReal = 0;
let statDummy = 0;

// ── DOM refs ──────────────────────────────────────────────────────────────────
const authScreen = document.getElementById("auth-screen");
const chatScreen = document.getElementById("chat-screen");
const authStatus = document.getElementById("auth-status");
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

// Stats elements
const statRealEl = document.getElementById("stat-real");
const statDummyEl = document.getElementById("stat-dummy");
const statBucketEl = document.getElementById("stat-bucket");
const statJitterEl = document.getElementById("stat-jitter");

function updateStats(type, bucket, jitter) {
    if (type === "real") { statReal++; statRealEl.textContent = statReal; }
    if (type === "dummy") { statDummy++; statDummyEl.textContent = statDummy; }
    if (bucket) statBucketEl.textContent = bucket >= 1024 ? `${bucket / 1024}KB` : `${bucket}B`;
    if (jitter !== undefined) statJitterEl.textContent = `${jitter}ms`;
}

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
    showAuthStatus("Creating account...", "#22d3ee");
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

    // Check for Web Crypto API (Secure Context)
    if (!window.crypto || !window.crypto.subtle) {
        showAuthStatus("⚠️ E2E Encryption requires HTTPS!", "#ef4444");
        alert("SECURITY ERROR:\n\nThis app uses the Web Crypto API, which is BLOCKED on insecure HTTP.\n\nPlease use HTTPS (ngrok) or localhost.");
        return;
    }

    showAuthStatus("Signing in...", "#22d3ee");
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

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connectWebSocket() {
    ws = new WebSocket(WS_URL);
    ws.onopen = () => {
        ws.send(JSON.stringify({ type: "auth", token: sessionToken }));
        startHeartbeat();
    };
    ws.onmessage = (event) => handleWsMessage(JSON.parse(event.data));
    ws.onerror = () => console.error("WebSocket error");
    ws.onclose = () => { stopHeartbeat(); console.log("WebSocket closed"); };
}

async function handleWsMessage(data) {
    switch (data.type) {
        case "authenticated": break;
        case "user_list": renderUserList(data.users); break;
        case "dh-public": await handleDhPublic(data); break;
        case "secure-message": await handleIncomingMessage(data); break;
        case "typing": handleTypingIndicator(data); break;
    }
}

// ── Heartbeat (Dummy Traffic) ─────────────────────────────────────────────────
function startHeartbeat() {
    stopHeartbeat();
    function sendDummy() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const dummy = { type: "dummy", noise: generateNoise(400) };
        const { padded, bucket } = padPayload(JSON.stringify(dummy));
        ws.send(padded);
        updateStats("dummy", bucket, undefined);
        // Schedule next heartbeat in 5–10 seconds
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

// ── ECDH Key Exchange ─────────────────────────────────────────────────────────
const KEY_STORAGE_PREFIX = "sc_phase3_key_";

async function ensureCryptoState(username) {
    if (!cryptoState[username]) cryptoState[username] = { keyPair: null, sharedKey: null, sentPublic: false };
    const state = cryptoState[username];

    // 1. Try to use our persistent static keypair for everyone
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
                console.log("[CRYPTO] Loaded persistent keypair from storage");
            } catch (e) {
                console.error("[CRYPTO] Failed to load stored key, generating new one:", e);
            }
        }

        // Use identity key if loaded, else generate new identity key and save it
        if (!state.keyPair) {
            state.keyPair = await crypto.subtle.generateKey(
                { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]
            );
            // Export and save
            const pub = await crypto.subtle.exportKey("jwk", state.keyPair.publicKey);
            const priv = await crypto.subtle.exportKey("jwk", state.keyPair.privateKey);
            localStorage.setItem(KEY_STORAGE_PREFIX + myUsername, JSON.stringify({ publicKey: pub, privateKey: priv }));
            console.log("[CRYPTO] Generated and saved new persistent keypair");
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
    showToast(`🔑 Sent ECDH key to ${toUser} (padded to ${bucket}B)`);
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
        showToast(`🔒 Secure + obfuscated channel with ${from}`);
        if (selectedUser === from) updateKeyBadge(true);

        // Anti-Deadlock: Force resend if needed
        const now = Date.now();
        if (!state.lastSentTime || (now - state.lastSentTime > 5000)) {
            state.sentPublic = false;
        }

        if (!state.sentPublic) await sendPublicKey(from);

        // Load history after key exchange
        await loadHistory(from, state.sharedKey);

        if (state.pendingMessages) {
            for (const msg of state.pendingMessages) await decryptAndDisplay(msg);
            state.pendingMessages = [];
        }
        // Refresh chat if open
        if (selectedUser === from) renderMessages();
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

// ── Send Message (with Jitter + Padding) ──────────────────────────────────────
async function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || !selectedUser || !ws) return;
    const state = cryptoState[selectedUser];
    if (!state?.sharedKey) { showToast("⏳ Waiting for key exchange..."); return; }

    const { encryptedContent, iv } = await encryptMessage(text, state.sharedKey);

    // Show locally immediately
    pushMessage(selectedUser, { from: myUsername, text, ts: Date.now() });
    messageInput.value = "";
    messageInput.style.height = "auto";
    stopTyping();

    // Apply jitter delay before sending
    const jitter = Math.round(100 + Math.random() * 900);
    showToast(`⏱️ Jitter delay: ${jitter}ms`);
    await new Promise(resolve => setTimeout(resolve, jitter));

    const payload = JSON.stringify({
        type: "secure-message",
        to: selectedUser,
        encryptedContent,
        iv,
    });
    const { padded, bucket } = padPayload(payload);
    ws.send(padded);
    updateStats("real", bucket, jitter);
}

// ── Receive Message ───────────────────────────────────────────────────────────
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

// ── Message Rendering ─────────────────────────────────────────────────────────
function pushMessage(peer, msg) {
    if (!conversations[peer]) conversations[peer] = [];
    conversations[peer].push(msg);
    // Update last message preview
    lastMessages[peer] = { text: msg.text, ts: msg.ts, from: msg.from };
    // Track unread if not the active chat
    if (peer !== selectedUser && msg.from !== myUsername) {
        unreadCounts[peer] = (unreadCounts[peer] || 0) + 1;
    }
    if (selectedUser === peer || msg.from === myUsername) {
        appendBubble(msg);
    }
    // Refresh sidebar preview
    applyFilter();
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
      <span class="pad-badge">📦 ${bucket >= 1024 ? bucket / 1024 + "KB" : bucket + "B"} bucket</span>
      ${isSent ? '<span style="color:#67e8f9">✓✓</span>' : ""}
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
    // Filter out self (case-insensitive) to prevent self-key-exchange errors
    onlineUsers = users.filter(u => u.toLowerCase() !== myUsername.toLowerCase());

    // Auto-initiate key exchange with every online user immediately
    onlineUsers.forEach(u => {
        if (!cryptoState[u]?.sharedKey) {
            sendPublicKey(u).catch(e => console.error("Auto key exchange failed:", e));
        }
    });
    applyFilter();
}

function formatPreviewTime(ts) {
    if (!ts) return "";
    const now = Date.now();
    const diff = now - ts;
    const d = new Date(ts);
    if (diff < 60000) return "just now";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function applyFilter() {
    const q = userSearch.value.toLowerCase().trim();
    // Build combined list: online users + users we have history with
    const allUsers = new Set([...onlineUsers]);
    Object.keys(lastMessages).forEach(u => { if (u !== myUsername) allUsers.add(u); });
    const filtered = [...allUsers].filter(u => u.toLowerCase().includes(q));

    // Sort: users with messages first (by recency), then alphabetically
    filtered.sort((a, b) => {
        const ta = lastMessages[a]?.ts || 0;
        const tb = lastMessages[b]?.ts || 0;
        if (tb !== ta) return tb - ta;
        return a.localeCompare(b);
    });

    userList.innerHTML = "";
    if (!filtered.length) { userList.innerHTML = `<p class="empty-state">No other users online</p>`; return; }

    filtered.forEach(u => {
        const isOnline = onlineUsers.includes(u);
        const last = lastMessages[u];
        const unread = unreadCounts[u] || 0;
        const preview = last
            ? escapeHtml((last.from === myUsername ? "You: " : "") + last.text).slice(0, 42) + (last.text.length > 42 ? "…" : "")
            : (isOnline ? "🔒 Encrypted · Click to chat" : "No messages yet");
        const timeStr = last ? formatPreviewTime(last.ts) : "";

        const item = document.createElement("div");
        item.className = "user-item" + (u === selectedUser ? " active" : "");
        item.innerHTML = `
          <div class="avatar">${getInitials(u)}</div>
          <div class="user-item-info">
            <div class="user-item-header">
              <strong>${escapeHtml(u)}</strong>
              <span class="preview-time">${timeStr}</span>
            </div>
            <div class="user-item-footer">
              <small class="preview-text">${preview}</small>
              ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ""}
            </div>
          </div>
          <div class="user-status-dot${isOnline ? "" : " offline"}"></div>
        `;
        item.addEventListener("click", () => openChat(u));
        userList.appendChild(item);
    });
}

userSearch.addEventListener("input", applyFilter);

// ── Open Chat ─────────────────────────────────────────────────────────────────
async function openChat(username) {
    selectedUser = username;
    // Clear unread count
    unreadCounts[username] = 0;
    chatAvatar.textContent = getInitials(username);
    chatUsername.textContent = username;
    chatStatus.textContent = onlineUsers.includes(username) ? "🟢 Online · 🛡️ Obfuscated" : "⚫ Offline · 🛡️ Obfuscated";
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

// ── Event Listeners ───────────────────────────────────────────────────────────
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

// ── Utilities ─────────────────────────────────────────────────────────────────
function getInitials(name) { return name.slice(0, 2).toUpperCase(); }
function formatTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
function escapeHtml(text) { const d = document.createElement("div"); d.appendChild(document.createTextNode(text)); return d.innerHTML; }
