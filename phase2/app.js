/**
 * SC Web Application — Phase 2 Client
 * =====================================
 * ENCRYPTED CHAT — ECDH P-256 Key Exchange + AES-256-GCM
 *
 * Security flow:
 *   1. User logs in → receives session token
 *   2. WebSocket connects with token
 *   3. On chat open → generate ECDH keypair
 *   4. Exchange public keys via server
 *   5. Derive shared AES-256-GCM key locally
 *   6. Encrypt all messages with AES-GCM before sending
 *   7. Server only sees encrypted ciphertext + metadata
 *
 * ⚠️  CHANGE SERVER_IP BELOW to your server laptop's IP address!
 */

// ─── CONFIG ───────────────────────────────────────────────────────────────────
// Single port for HTTP + WebSocket — no more port confusion!
const SERVER_IP = window.location.hostname || "localhost";
const SERVER_PORT = window.location.port || 8003;
const WS_URL = `ws://${SERVER_IP}:${SERVER_PORT}/ws`;
const HTTP_URL = `http://${SERVER_IP}:${SERVER_PORT}`;
// ──────────────────────────────────────────────────────────────────────────────

// ── State ─────────────────────────────────────────────────────────────────────
let ws = null;
let myUsername = null;
let sessionToken = null;
let selectedUser = null;
let typingTimer = null;
let isTyping = false;

// Per-user crypto state: { keyPair, sharedKey, sentPublic }
const cryptoState = {};
// Per-user message history: { username: [{from, text, ts}] }
const conversations = {};
// Per-user unread count (messages received while chat not open)
const unreadCounts = {};
// Per-user last message preview: { text, ts, from }
const lastMessages = {};
// Encrypted history pending decryption: { username: [{encryptedContent, iv, from_user, to_user, timestamp}] }
const pendingHistory = {};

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

// ── Auth Tab Switching ────────────────────────────────────────────────────────
function switchTab(tab) {
    document.getElementById("tab-login").classList.toggle("active", tab === "login");
    document.getElementById("tab-register").classList.toggle("active", tab === "register");
    document.getElementById("form-login").style.display = tab === "login" ? "flex" : "none";
    document.getElementById("form-register").style.display = tab === "register" ? "flex" : "none";
    document.getElementById("form-login").style.flexDirection = "column";
    document.getElementById("form-login").style.gap = "0.9rem";
    document.getElementById("form-register").style.flexDirection = "column";
    document.getElementById("form-register").style.gap = "0.9rem";
    authStatus.textContent = "";
}

// ── HTTP Helpers ──────────────────────────────────────────────────────────────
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
    if (password.length < 4) { showAuthStatus("Password must be at least 4 characters."); return; }

    showAuthStatus("Creating account...", "#6366f1");
    const result = await apiPost("/api/register", { username, password });
    if (result.ok) {
        showAuthStatus("Account created! Please sign in.", "#25d366");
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

    showAuthStatus("Signing in...", "#6366f1");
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
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        handleWsMessage(data);
    };

    ws.onerror = () => console.error("WebSocket error");
    ws.onclose = () => console.log("WebSocket closed");
}

async function handleWsMessage(data) {
    switch (data.type) {
        case "authenticated":
            break;

        case "user_list":
            renderUserList(data.users);
            break;

        case "dh-public":
            await handleDhPublic(data);
            break;

        case "secure-message":
            await handleIncomingMessage(data);
            break;

        case "typing":
            handleTypingIndicator(data);
            break;
    }
}

// ── ECDH Key Exchange ───────────────────────────────────────────────────────────────────
const KEY_STORAGE_PREFIX = "sc_phase2_key_";

async function ensureCryptoState(username) {
    if (!cryptoState[username]) {
        cryptoState[username] = { keyPair: null, sharedKey: null, sentPublic: false };
    }
    const state = cryptoState[username];

    // 1. Try to use our persistent static keypair for everyone (simplifies Phase 2)
    // In a real Signal protocol we'd have identity keys + ephemeral keys.
    // Here we'll use one static ECDH keypair per device to allow history decryption.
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
    console.log(`[KEY] sendPublicKey called for ${toUser}, ws=${ws?.readyState}`);
    // Wait up to 3s for WS to be open
    for (let i = 0; i < 30; i++) {
        if (ws && ws.readyState === WebSocket.OPEN) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.error(`[KEY] WS not open after wait, giving up for ${toUser}`);
        return;
    }
    const state = await ensureCryptoState(toUser);
    if (state.sentPublic) {
        console.log(`[KEY] Already sent public key to ${toUser}, skipping`);
        return;
    }
    try {
        const exported = await crypto.subtle.exportKey("jwk", state.keyPair.publicKey);
        const msg = JSON.stringify({ type: "dh-public", to: toUser, publicKey: exported });
        ws.send(msg);
        state.sentPublic = true;
        console.log(`[KEY] ✓ Sent public key to ${toUser} (${msg.length}B)`);
        showToast(`🔑 Sent ECDH public key to ${toUser}`);
    } catch (e) {
        console.error(`[KEY] sendPublicKey FAILED for ${toUser}:`, e);
        state.sentPublic = false;
    }
}

async function handleDhPublic(data) {
    const { from, publicKey: jwk } = data;
    console.log(`[KEY] handleDhPublic received from ${from}`);
    try {
        const state = await ensureCryptoState(from);
        console.log(`[KEY] importing their public key from ${from}...`);
        const theirPublic = await crypto.subtle.importKey(
            "jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, []
        );
        console.log(`[KEY] deriving shared key with ${from}...`);
        state.sharedKey = await crypto.subtle.deriveKey(
            { name: "ECDH", public: theirPublic },
            state.keyPair.privateKey,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"]
        );
        console.log(`[KEY] ✓ Shared key derived with ${from}!`);

        showToast(`🔒 Secure channel established with ${from}`);
        if (selectedUser === from) updateKeyBadge(true);

        // Send our key back if we haven't yet
        if (!state.sentPublic) {
            console.log(`[KEY] sending our key back to ${from}`);
            await sendPublicKey(from);
        }

        // Load encrypted history from server and decrypt it
        await loadHistory(from, state.sharedKey);

        // Decrypt any queued live messages
        if (state.pendingMessages && state.pendingMessages.length > 0) {
            for (const msg of state.pendingMessages) {
                await decryptAndDisplay(msg);
            }
            state.pendingMessages = [];
        }

        // Refresh chat if this conversation is open
        if (selectedUser === from) renderMessages();

    } catch (e) {
        console.error(`[KEY] handleDhPublic FAILED from ${from}:`, e);
        showToast(`⚠️ Key exchange failed with ${from} — check console`);
        if (cryptoState[from]) {
            cryptoState[from].sentPublic = false;
            cryptoState[from].sharedKey = null;
        }
    }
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
                    ts: new Date(row.timestamp + "Z").getTime(), // treat as UTC
                };
                if (!conversations[peer]) conversations[peer] = [];
                conversations[peer].push(msg);
                lastMessages[peer] = { text: msg.text, ts: msg.ts, from: msg.from };
            } catch (e) {
                console.warn(`[HISTORY] Failed to decrypt a message from ${peer}:`, e);
            }
        }
        applyFilter();
    } catch (e) {
        console.error("[HISTORY] Failed to load history:", e);
    }
}


// ── Encryption / Decryption ───────────────────────────────────────────────────
function bufToB64(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function b64ToBuf(b64) {
    return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

async function encryptMessage(text, sharedKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(text);
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sharedKey, encoded);
    return {
        encryptedContent: bufToB64(cipherBuf),
        iv: bufToB64(iv),
    };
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
    if (!state?.sharedKey) {
        showToast("⏳ Waiting for key exchange to complete...");
        return;
    }

    const { encryptedContent, iv } = await encryptMessage(text, state.sharedKey);

    // Display locally (we know the plaintext)
    pushMessage(selectedUser, { from: myUsername, text, ts: Date.now() });

    // Send encrypted over WebSocket
    ws.send(JSON.stringify({
        type: "secure-message",
        to: selectedUser,
        encryptedContent,
        iv,
    }));

    messageInput.value = "";
    messageInput.style.height = "auto";
    stopTyping();
}

// ── Receive Message ───────────────────────────────────────────────────────────
async function handleIncomingMessage(data) {
    const { from, encryptedContent, iv } = data;
    const state = cryptoState[from];

    if (!state?.sharedKey) {
        // Queue for later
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
    } catch (e) {
        console.error("Decryption failed:", e);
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
    wrap.innerHTML = `
    <div class="bubble">${escapeHtml(msg.text)}</div>
    <div class="bubble-meta">
      ${isSent ? "You" : msg.from} · ${formatTime(msg.ts)}
      <span class="enc-badge">🔒 AES-256-GCM</span>
      ${isSent ? '<span style="color:#6ee7b7">✓✓</span>' : ""}
    </div>
  `;
    chatMessages.appendChild(wrap);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function renderMessages() {
    chatMessages.innerHTML = "";
    const msgs = conversations[selectedUser] || [];
    msgs.forEach(appendBubble);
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
    if (!filtered.length) {
        userList.innerHTML = `<p class="empty-state">No other users online</p>`;
        return;
    }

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
    chatStatus.textContent = onlineUsers.includes(username) ? "🟢 Online" : "⚫ Offline";

    noChat.style.display = "none";
    activeChat.style.display = "flex";
    activeChat.classList.add("visible");

    sidebar.classList.add("hidden");
    chatPanel.classList.add("visible");
    mobileBack.style.display = "block";

    const state = cryptoState[username];
    updateKeyBadge(state?.sharedKey != null);

    renderMessages();
    messageInput.focus();

    // Initiate key exchange (may already be done from auto-exchange)
    await sendPublicKey(username);
    // Refresh badge
    updateKeyBadge(cryptoState[username]?.sharedKey != null);
    applyFilter();
}

function updateKeyBadge(ready) {
    if (ready) {
        keyBadge.textContent = "🔒 Encrypted";
        keyBadge.className = "key-badge ready";
    } else {
        keyBadge.textContent = "🔑 Exchanging keys...";
        keyBadge.className = "key-badge pending";
    }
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

function removeTypingIndicator(username) {
    document.getElementById(`typing-${username}`)?.remove();
}

function startTyping() {
    if (!isTyping && selectedUser && ws) {
        isTyping = true;
        ws.send(JSON.stringify({ type: "typing", to: selectedUser, typing: true }));
    }
    clearTimeout(typingTimer);
    typingTimer = setTimeout(stopTyping, 2000);
}

function stopTyping() {
    if (isTyping && selectedUser && ws) {
        isTyping = false;
        ws.send(JSON.stringify({ type: "typing", to: selectedUser, typing: false }));
    }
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

messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});

messageInput.addEventListener("input", () => {
    messageInput.style.height = "auto";
    messageInput.style.height = Math.min(messageInput.scrollHeight, 120) + "px";
    startTyping();
});

logoutBtn.addEventListener("click", () => {
    if (ws) ws.close();
    location.reload();
});

mobileBack.addEventListener("click", () => {
    sidebar.classList.remove("hidden");
    chatPanel.classList.remove("visible");
    mobileBack.style.display = "none";
    selectedUser = null;
    noChat.style.display = "flex";
    activeChat.style.display = "none";
    activeChat.classList.remove("visible");
});

// Keyboard shortcuts for auth forms
document.getElementById("login-password").addEventListener("keydown", e => {
    if (e.key === "Enter") handleLogin();
});
document.getElementById("reg-confirm").addEventListener("keydown", e => {
    if (e.key === "Enter") handleRegister();
});

// ── Utilities ─────────────────────────────────────────────────────────────────
function getInitials(name) { return name.slice(0, 2).toUpperCase(); }
function formatTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
function escapeHtml(text) {
    const div = document.createElement("div");
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
}
