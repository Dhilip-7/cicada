/**
 * SC Web Application — Phase 1 Client
 * =====================================
 * PLAIN TEXT CHAT — No encryption whatsoever.
 * Messages are sent as raw JSON strings over WebSocket.
 *
 * ⚠️  CHANGE SERVER_IP BELOW to your server laptop's IP address!
 */

// ─── CONFIG ───────────────────────────────────────────────────────────────────
// Auto-detects the server from the browser URL — no manual IP needed!
// If you open http://192.168.1.x:8000, it connects WebSocket to 192.168.1.x:8001
// If you open http://localhost:8000, it connects to localhost:8001
const SERVER_IP = window.location.hostname || "localhost";
const SERVER_PORT = 8001;
const WS_URL = `ws://${SERVER_IP}:${SERVER_PORT}`;
// ──────────────────────────────────────────────────────────────────────────────

// ── State ─────────────────────────────────────────────────────────────────────
let ws = null;
let myUsername = null;
let selectedUser = null;
let typingTimer = null;
let isTyping = false;
const conversations = {};   // { username: [{ from, text, ts }] }

// ── DOM refs ──────────────────────────────────────────────────────────────────
const loginScreen = document.getElementById("login-screen");
const chatScreen = document.getElementById("chat-screen");
const usernameInput = document.getElementById("username-input");
const joinBtn = document.getElementById("join-btn");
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
const connBar = document.getElementById("conn-bar");
const connText = document.getElementById("conn-text");
const mobileBack = document.getElementById("mobile-back");
const sidebar = document.getElementById("sidebar");
const chatPanel = document.getElementById("chat-panel");

// ── Helpers ───────────────────────────────────────────────────────────────────
function getInitials(name) {
    return name.slice(0, 2).toUpperCase();
}

function showStatus(msg, color = "#f59e0b") {
    authStatus.textContent = msg;
    authStatus.style.color = color;
}

function setConnBar(msg, show = true) {
    connBar.classList.toggle("hidden", !show);
    connText.textContent = msg;
}

function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function formatTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connect(username) {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
        setConnBar("", false);
        ws.send(JSON.stringify({ type: "join", username }));
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        handleMessage(data);
    };

    ws.onerror = () => {
        setConnBar(`⚠️ Cannot connect to server at ${WS_URL}. Check SERVER_IP in app.js.`);
    };

    ws.onclose = () => {
        setConnBar("🔴 Disconnected from server. Refresh to reconnect.");
    };
}

function handleMessage(data) {
    switch (data.type) {

        case "joined":
            myUsername = data.username;
            myAvatar.textContent = getInitials(myUsername);
            myUsernameEl.textContent = myUsername;
            loginScreen.classList.remove("active");
            chatScreen.classList.add("active");
            chatScreen.style.display = "flex";
            loginScreen.style.display = "none";
            break;

        case "error":
            showStatus("⚠️ " + data.message);
            break;

        case "user_list":
            renderUserList(data.users);
            break;

        case "message":
            receiveMessage(data);
            break;

        case "typing":
            handleTypingIndicator(data);
            break;
    }
}

// ── User List ─────────────────────────────────────────────────────────────────
let onlineUsers = [];

function renderUserList(users) {
    onlineUsers = users.filter(u => u.username !== myUsername);
    applyUserFilter();
}

function applyUserFilter() {
    const q = userSearch.value.toLowerCase().trim();
    const filtered = onlineUsers.filter(u => u.username.toLowerCase().includes(q));

    userList.innerHTML = "";
    if (filtered.length === 0) {
        userList.innerHTML = `<p class="empty-state">No other users online</p>`;
        return;
    }

    filtered.forEach(u => {
        const item = document.createElement("div");
        item.className = "user-item" + (u.username === selectedUser ? " active" : "");
        item.innerHTML = `
      <div class="avatar">${getInitials(u.username)}</div>
      <div class="user-item-info">
        <strong>${u.username}</strong>
        <small>🟢 Online</small>
      </div>
      <div class="user-status-dot"></div>
    `;
        item.addEventListener("click", () => openChat(u.username));
        userList.appendChild(item);
    });
}

userSearch.addEventListener("input", applyUserFilter);

// ── Chat ──────────────────────────────────────────────────────────────────────
function openChat(username) {
    selectedUser = username;
    chatAvatar.textContent = getInitials(username);
    chatUsername.textContent = username;
    chatStatus.textContent = "🟢 Online";
    chatStatus.style.color = "#25d366";

    noChat.style.display = "none";
    activeChat.style.display = "flex";
    activeChat.classList.add("visible");

    // Mobile: show chat panel
    sidebar.classList.add("hidden");
    chatPanel.classList.add("visible");
    mobileBack.style.display = "block";

    renderMessages();
    scrollToBottom();
    applyUserFilter();
    messageInput.focus();
}

function renderMessages() {
    chatMessages.innerHTML = "";
    const msgs = conversations[selectedUser] || [];
    msgs.forEach(msg => appendBubble(msg));
}

function appendBubble(msg) {
    const wrap = document.createElement("div");
    const isSent = msg.from === myUsername;
    wrap.className = `bubble-wrap ${isSent ? "sent" : "received"}`;
    wrap.innerHTML = `
    <div class="bubble">${escapeHtml(msg.text)}</div>
    <div class="bubble-meta">
      ${isSent ? "You" : msg.from} · ${formatTime(msg.ts)}
      ${isSent ? '<span style="color:#25d366">✓✓</span>' : ""}
    </div>
  `;
    chatMessages.appendChild(wrap);
    scrollToBottom();
}

function receiveMessage(data) {
    const { from, message, timestamp } = data;
    if (!conversations[from]) conversations[from] = [];
    const msg = { from, text: message, ts: Date.now() };
    conversations[from].push(msg);

    if (selectedUser === from) {
        appendBubble(msg);
    }
    // Remove typing indicator
    removeTypingIndicator(from);
}

function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || !selectedUser || !ws) return;

    const msg = { from: myUsername, text, ts: Date.now() };
    if (!conversations[selectedUser]) conversations[selectedUser] = [];
    conversations[selectedUser].push(msg);
    appendBubble(msg);

    // Send plain text over WebSocket — no encryption!
    ws.send(JSON.stringify({
        type: "message",
        to: selectedUser,
        message: text,
    }));

    messageInput.value = "";
    messageInput.style.height = "auto";
    stopTyping();
}

// ── Typing Indicators ─────────────────────────────────────────────────────────
function handleTypingIndicator(data) {
    if (data.from !== selectedUser) return;
    if (data.typing) {
        showTypingIndicator(data.from);
    } else {
        removeTypingIndicator(data.from);
    }
}

function showTypingIndicator(username) {
    removeTypingIndicator(username);
    const el = document.createElement("div");
    el.className = "typing-indicator";
    el.id = `typing-${username}`;
    el.innerHTML = `
    <div class="avatar" style="width:28px;height:28px;font-size:0.7rem">${getInitials(username)}</div>
    <div class="typing-dots">
      <span></span><span></span><span></span>
    </div>
  `;
    chatMessages.appendChild(el);
    scrollToBottom();
}

function removeTypingIndicator(username) {
    const el = document.getElementById(`typing-${username}`);
    if (el) el.remove();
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

// ── Event Listeners ───────────────────────────────────────────────────────────
joinBtn.addEventListener("click", () => {
    const name = usernameInput.value.trim();
    if (!name) { showStatus("Please enter a username."); return; }
    if (name.length < 2) { showStatus("Username must be at least 2 characters."); return; }
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) { showStatus("Only letters, numbers, _ and - allowed."); return; }
    showStatus("Connecting...", "#25d366");
    connect(name);
});

usernameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") joinBtn.click();
});

sendBtn.addEventListener("click", sendMessage);

messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
});

messageInput.addEventListener("input", () => {
    // Auto-resize textarea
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

// ── Security ──────────────────────────────────────────────────────────────────
function escapeHtml(text) {
    const div = document.createElement("div");
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
}
