import "./style.css";
import { auth } from "./firebase.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "firebase/auth";

const API = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8080").replace(/\/$/, "");
const app = document.querySelector("#app");
let user = null;
let profile = null;
let activeChatId = null;
let authMode = "login";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

async function api(path, options = {}) {
  if (!user) throw new Error("Please sign in first.");
  const token = await user.getIdToken();
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return response;
}

function authView() {
  app.innerHTML = `
    <main class="auth">
      <section class="panel auth-panel">
        <div class="brand">✦ Jauvexa AI</div>
        <p class="muted">Your AI assistant for learning and projects</p>
        <div class="tabs">
          <button id="loginTab" class="${authMode === "login" ? "active" : ""}">Login</button>
          <button id="signupTab" class="${authMode === "signup" ? "active" : ""}">Create account</button>
        </div>
        <form id="authForm">
          <label>Email address<input id="email" type="email" autocomplete="email" required /></label>
          <label>Password<input id="password" type="password" minlength="6" autocomplete="current-password" required /></label>
          <button class="primary" type="submit">${authMode === "login" ? "Sign in" : "Create account"}</button>
        </form>
        <p id="authError" class="error" role="alert"></p>
      </section>
    </main>`;

  document.querySelector("#loginTab").onclick = () => { authMode = "login"; authView(); };
  document.querySelector("#signupTab").onclick = () => { authMode = "signup"; authView(); };

  document.querySelector("#authForm").onsubmit = async (event) => {
    event.preventDefault();
    const email = document.querySelector("#email").value.trim();
    const password = document.querySelector("#password").value;
    const error = document.querySelector("#authError");
    error.textContent = "";
    try {
      if (authMode === "login") {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      error.textContent = friendlyAuthError(err);
    }
  };
}

function friendlyAuthError(error) {
  const map = {
    "auth/email-already-in-use": "This email is already registered. Please sign in.",
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/user-not-found": "No account found for this email.",
    "auth/wrong-password": "Email or password is incorrect."
  };
  return map[error.code] || error.message || "Authentication failed.";
}

function shell() {
  app.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand">✦ Jauvexa AI</div>
        <button id="newChat" class="newchat">＋ New chat</button>
        <button id="historyBtn" class="sidebtn">◷ Chat history</button>
        <button id="projectBtn" class="sidebtn">▤ Project maker</button>
        <button id="adminBtn" class="sidebtn ${profile?.admin ? "" : "hidden"}">⚙ Admin panel</button>
        <div class="grow"></div>
        <div class="account"><span class="muted">Signed in as</span><b>${escapeHtml(user.email)}</b></div>
        <button id="logout" class="sidebtn">↪ Log out</button>
      </aside>
      <main class="main">
        <header><strong>Jauvexa AI</strong><span class="muted desktop-email">${escapeHtml(user.email)}</span></header>
        <section id="content" class="content"></section>
      </main>
    </div>`;

  document.querySelector("#logout").onclick = () => signOut(auth);
  document.querySelector("#newChat").onclick = chatView;
  document.querySelector("#historyBtn").onclick = historyView;
  document.querySelector("#projectBtn").onclick = projectView;
  if (profile?.admin) document.querySelector("#adminBtn").onclick = adminView;
  chatView();
}

function chatView() {
  activeChatId = null;
  const content = document.querySelector("#content");
  content.innerHTML = `
    <div class="welcome"><div class="orb">✦</div><h1>What can I help you with?</h1>
      <p class="muted">Ask anything. Jauvexa AI is ready to help.</p></div>
    <div id="messages" class="messages"></div>
    <form id="chatForm" class="composer">
      <textarea id="chatInput" rows="2" maxlength="12000" placeholder="Message Jauvexa AI..." required></textarea>
      <button class="primary" id="sendButton">Send ↑</button>
    </form>`;

  document.querySelector("#chatForm").onsubmit = async (event) => {
    event.preventDefault();
    const input = document.querySelector("#chatInput");
    const button = document.querySelector("#sendButton");
    const message = input.value.trim();
    if (!message) return;

    addMessage("You", message);
    input.value = "";
    button.disabled = true;
    button.textContent = "Thinking…";
    try {
      const response = await api("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message, chatId: activeChatId || undefined })
      });
      const data = await response.json();
      activeChatId = data.chatId;
      addMessage("Jauvexa AI", data.answer);
    } catch (error) {
      addMessage("Error", error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Send ↑";
      input.focus();
    }
  };
}

function addMessage(who, text) {
  const container = document.querySelector("#messages");
  if (!container) return;
  const article = document.createElement("article");
  article.className = "message";
  const heading = document.createElement("b");
  heading.textContent = who;
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  article.append(heading, paragraph);
  container.append(article);
  container.scrollTop = container.scrollHeight;
}

async function historyView() {
  const content = document.querySelector("#content");
  content.innerHTML = `<h2>Chat history</h2><p class="muted">Loading conversations…</p>`;
  try {
    const data = await (await api("/api/chats")).json();
    content.innerHTML = `<h2>Chat history</h2>`;
    if (!data.chats.length) {
      content.insertAdjacentHTML("beforeend", `<p class="muted">No conversations yet. Start a new chat.</p>`);
      return;
    }

    for (const chat of data.chats) {
      const button = document.createElement("button");
      button.className = "historyitem";
      button.textContent = chat.title || "Conversation";
      button.onclick = async () => {
        try {
          const detail = await (await api(`/api/chats/${encodeURIComponent(chat.id)}`)).json();
          activeChatId = detail.id;
          content.innerHTML = `<h2>${escapeHtml(detail.title || "Conversation")}</h2><div id="messages" class="messages"></div>`;
          for (const message of detail.messages || []) {
            addMessage(message.role === "assistant" ? "Jauvexa AI" : "You", message.text);
          }
        } catch (error) {
          content.textContent = error.message;
        }
      };
      content.append(button);
    }
  } catch (error) {
    content.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function projectView() {
  const content = document.querySelector("#content");
  content.innerHTML = `
    <div class="project">
      <p class="eyebrow">PROJECT STUDIO</p>
      <h1>School & College Project Maker</h1>
      <p class="muted">Generate a structured project report and download it as a PDF. No payment is required.</p>
      <div class="success">✓ Project generation is currently available without payment.</div>
      <form id="projectForm" class="projectform">
        <label>Project topic<input id="topic" maxlength="300" placeholder="e.g. Artificial Intelligence and its Applications" required /></label>
        <div class="two">
          <label>Level<select id="level"><option value="school">School</option><option value="college">College</option></select></label>
          <label>Language<select id="language"><option>English</option><option>Hindi</option><option>Hinglish</option></select></label>
        </div>
        <label>Student name (optional)<input id="studentName" maxlength="100" placeholder="Your name" /></label>
        <label>Class / course (optional)<input id="className" maxlength="100" placeholder="Class 12 / BCA / B.Tech" /></label>
        <label>School / college (optional)<input id="institution" maxlength="160" placeholder="Institution name" /></label>
        <button class="primary" id="generateButton">Generate & download PDF</button>
        <p id="projectStatus" class="muted" aria-live="polite"></p>
      </form>
    </div>`;

  document.querySelector("#projectForm").onsubmit = generateProject;
}

async function generateProject(event) {
  event.preventDefault();
  const status = document.querySelector("#projectStatus");
  const button = document.querySelector("#generateButton");
  status.textContent = "Generating your project. This may take a little while…";
  button.disabled = true;
  try {
    const response = await api("/api/projects/generate", {
      method: "POST",
      body: JSON.stringify({
        topic: document.querySelector("#topic").value.trim(),
        level: document.querySelector("#level").value,
        language: document.querySelector("#language").value,
        studentName: document.querySelector("#studentName").value.trim(),
        className: document.querySelector("#className").value.trim(),
        institution: document.querySelector("#institution").value.trim()
      })
    });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `Jauvexa-Project-${Date.now()}.pdf`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    status.textContent = "PDF generated and downloaded. Check your Downloads folder.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function adminView() {
  const content = document.querySelector("#content");
  content.innerHTML = `<h2>Admin dashboard</h2><p class="muted">Loading user data…</p>`;
  try {
    const data = await (await api("/api/admin/overview")).json();
    content.innerHTML = `
      <p class="eyebrow">ADMINISTRATION</p><h1>Admin dashboard</h1>
      <div class="stats">
        <div class="stat"><b>${Number(data.totalUsers)}</b><span>Total registered users</span></div>
        <div class="stat"><b>${data.users.length}</b><span>Users listed below</span></div>
      </div>
      <div class="section-head"><h2>Latest users</h2><button id="refreshAdmin" class="secondary">Refresh</button></div>
      <div id="userRows"></div>`;
    const rows = document.querySelector("#userRows");
    for (const account of data.users) {
      const row = document.createElement("div");
      row.className = "userrow";
      const details = document.createElement("div");
      details.innerHTML = `<b>${escapeHtml(account.email || "No email")}</b><small>${escapeHtml(account.uid)}</small>`;
      const button = document.createElement("button");
      button.className = "danger";
      button.textContent = account.disabled ? "Enable" : "Disable";
      button.onclick = async () => {
        button.disabled = true;
        try {
          await api(`/api/admin/users/${encodeURIComponent(account.uid)}/${account.disabled ? "enable" : "disable"}`, {
            method: "POST", body: "{}"
          });
          await adminView();
        } catch (error) {
          alert(error.message);
          button.disabled = false;
        }
      };
      row.append(details, button);
      rows.append(row);
    }
    document.querySelector("#refreshAdmin").onclick = adminView;
  } catch (error) {
    content.innerHTML = `<h2>Admin dashboard</h2><p class="error">${escapeHtml(error.message)}</p>`;
  }
}

onAuthStateChanged(auth, async (currentUser) => {
  user = currentUser;
  if (!currentUser) {
    profile = null;
    authView();
    return;
  }
  app.innerHTML = `<main class="auth"><section class="panel"><div class="brand">✦ Jauvexa AI</div><p class="muted">Loading your account…</p></section></main>`;
  try {
    const response = await api("/api/me");
    profile = await response.json();
    shell();
  } catch (error) {
    app.innerHTML = `<main class="auth"><section class="panel"><h2>Unable to connect</h2><p class="error">${escapeHtml(error.message)}</p><p class="muted">Check that the backend is running and the environment settings are correct.</p><button id="retry" class="primary">Retry</button><button id="logoutError" class="secondary">Sign out</button></section></main>`;
    document.querySelector("#retry").onclick = () => location.reload();
    document.querySelector("#logoutError").onclick = () => signOut(auth);
  }
});
