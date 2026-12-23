import { VoculaNetwork } from "./network.js";
import { getOrCreateIdentity, signPost, shortAuthor, createEncryptedBackup, restoreEncryptedBackup } from "./identity.js";
import { saveIdentityRecord, listPosts, listPeers } from "./storage.js";

const network = new VoculaNetwork();
let identity = null;
let pageReady = false;
let navigationBusy = false;
let networkBooted = false;
const CONSENT_KEY = "vocula_terms_acceptance";
const TERMS_VERSION = "2026-12-24";
const protectedPaths = ["/posts.html", "/tl.html", "/settings.html"];

function hasTermsConsent() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) || "null");
    return saved?.version === TERMS_VERSION && typeof saved.acceptedAt === "string";
  } catch { return false; }
}

function isProtectedPath(pathname = location.pathname) {
  return protectedPaths.some(path => pathname.toLowerCase().endsWith(path));
}

async function startNetwork() {
  if (networkBooted) return;
  await network.start();
  networkBooted = true;
}

function setupConsentPage() {
  const checkbox = $("terms-checkbox");
  const button = $("accept-terms");
  const card = $("consent-card");
  const entry = $("app-entry");
  if (!checkbox || !button) return;
  if (hasTermsConsent()) {
    card?.classList.add("is-hidden");
    entry?.classList.remove("is-hidden");
    const status = document.querySelector(".consent-status");
    if (status) status.textContent = "AGREEMENT SAVED";
    startNetwork().catch(error => showNotice(error.message || "Vocula could not start.", true));
    return;
  }
  button.disabled = false;
  const syncConsentButton = () => { button.setAttribute("aria-disabled", String(!checkbox.checked)); };
  checkbox.addEventListener("input", syncConsentButton);
  checkbox.addEventListener("change", syncConsentButton);
  syncConsentButton();
  button.addEventListener("click", async () => {
    if (!checkbox.checked) {
      showNotice("Please check the box to agree to the Terms of Use.", true);
      return;
    }
    const record = { version: TERMS_VERSION, acceptedAt: new Date().toISOString() };
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(record));
    } catch {
      showNotice("Your browser could not save the agreement. Please enable site storage to continue.", true);
      return;
    }
    card?.classList.add("is-hidden");
    entry?.classList.remove("is-hidden");
    button.disabled = true;
    await startNetwork();
  });
}
const $ = id => document.getElementById(id);

function showNotice(message, error = false) {
  const root = $("notices");
  if (!root) return;
  const item = document.createElement("p");
  item.className = error ? "notice error" : "notice";
  item.textContent = message;
  root.prepend(item);
  while (root.children.length > 4) root.lastElementChild.remove();
}

function showMessage(text, sender) {
  const root = $("messages");
  if (!root) return;
  root.querySelector(".muted")?.remove();
  const item = document.createElement("div");
  const label = document.createElement("small");
  const body = document.createElement("div");
  item.className = "message";
  label.textContent = sender;
  body.textContent = text;
  item.append(label, body);
  root.append(item);
  root.scrollTop = root.scrollHeight;
}

function updateNetworkStatus() {
  const status = $("connection-status");
  const count = $("connected-count");
  if (!status || !count) return;
  const n = network.connectedCount();
  count.textContent = String(n);
  status.textContent = n ? "Connected to " + n : "Not connected";
  status.classList.toggle("connected", n > 0);
}

async function renderPeerList() {
  const root = $("peer-list");
  if (!root || !network.started) return;
  const peers = await listPeers();
  const connected = peers.filter(peer => network.isConnected(peer.id));
  const count = $("peer-count");
  if (count) count.textContent = String(peers.length);
  root.replaceChildren();
  if (!peers.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "No peers discovered yet. Connect to someone to get started.";
    root.append(li);
    return;
  }
  for (const peer of peers) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = peer.id + (network.isConnected(peer.id) ? " · Connected" : "");
    li.append(label);
    if (peer.id !== network.nodeId && !network.isConnected(peer.id)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary compact";
      button.textContent = "Connect";
      button.addEventListener("click", async () => {
        const input = $("target-node-id");
        if (input) input.value = peer.id;
        await requestIntroducedConnection();
      });
      li.append(" ", button);
    }
    root.append(li);
  }
}

async function initializeSettingsPage() {
  if (!identity) identity = await getOrCreateIdentity();
  const accountId = $("account-id");
  if (accountId) accountId.textContent = shortAuthor(identity.author);
  const displayName = $("display-name");
  if (displayName) displayName.value = identity.displayName || "";
  const nodeId = $("node-id");
  if (nodeId) nodeId.textContent = network.nodeId || "Starting...";
  updateNetworkStatus();
  await renderPeerList();

  $("save-name")?.addEventListener("click", async () => {
    const name = $("display-name").value.trim();
    if (name.length > 40) return showNotice("Display names must be 40 characters or fewer.", true);
    identity.displayName = name;
    await saveIdentityRecord(identity);
    showNotice(name ? "Display name saved as “" + name + "”." : "Display name cleared.");
  });

  $("export-backup")?.addEventListener("click", async () => {
    const password = $("backup-password").value;
    const confirmation = $("backup-confirm").value;
    if (password.length < 12) return showNotice("Use a backup password with at least 12 characters.", true);
    if (password !== confirmation) return showNotice("The passwords do not match.", true);
    try {
      const backup = await createEncryptedBackup(identity, password);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "vocula-account-backup.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showNotice("Encrypted account backup downloaded. Keep the file and password safe.");
    } catch (error) {
      showNotice(error.message || "Could not create the backup.", true);
    }
  });

  $("restore-backup")?.addEventListener("click", async () => {
    const file = $("restore-file").files[0];
    const password = $("restore-password").value;
    if (!file || !password) return showNotice("Choose a backup file and enter its password.", true);
    try {
      const restored = await restoreEncryptedBackup(JSON.parse(await file.text()), password);
      if (!confirm("Restore this account and replace the identity currently stored in this browser?")) return;
      await saveIdentityRecord(restored);
      identity = restored;
      if ($("account-id")) $("account-id").textContent = shortAuthor(identity.author);
      if ($("display-name")) $("display-name").value = identity.displayName || "";
      showNotice("Account identity restored. Your display name, posts, and peer list were kept.");
    } catch (error) {
      showNotice(error.message || "Could not restore the backup.", true);
    }
  });

  $("create-offer")?.addEventListener("click", async () => {
    try {
      const signal = await network.createOffer();
      $("local-signal").value = JSON.stringify(signal);
      $("pairing-help").textContent = "Copy this code and send it to the person you want to connect with.";
    } catch (error) { showNotice(error.message, true); }
  });

  $("accept-offer")?.addEventListener("click", async () => {
    try {
      const signal = JSON.parse($("remote-signal").value);
      const answer = await network.acceptOffer(signal);
      $("local-signal").value = JSON.stringify(answer);
      $("pairing-help").textContent = "Send this reply code back to the person who shared the first code.";
      updateNetworkStatus();
    } catch (error) { showNotice(error.message || "Could not process the connection code.", true); }
  });

  $("accept-answer")?.addEventListener("click", async () => {
    try {
      await network.acceptAnswer(JSON.parse($("remote-signal").value));
      $("pairing-help").textContent = "The connection is being established. This may take a moment.";
      updateNetworkStatus();
    } catch (error) { showNotice(error.message || "Could not process the reply code.", true); }
  });

  $("copy-signal")?.addEventListener("click", async () => {
    const value = $("local-signal").value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      $("copy-signal").textContent = "Copied";
    } catch {
      $("local-signal").select();
      document.execCommand("copy");
      $("copy-signal").textContent = "Copy the selected code";
    }
  });

  $("connect-introduced")?.addEventListener("click", requestIntroducedConnection);
  $("refresh-peers")?.addEventListener("click", renderPeerList);
  $("message-form")?.addEventListener("submit", event => {
    event.preventDefault();
    const input = $("message-input");
    const text = input.value.trim();
    if (!text) return;
    try {
      network.sendChat(text);
      showMessage(text, "You");
      input.value = "";
    } catch (error) { showNotice(error.message, true); }
  });
}

async function requestIntroducedConnection() {
  const target = $("target-node-id")?.value.trim();
  try {
    await network.connectIntroduced(target);
    showNotice("Connection request forwarded through the network.");
  } catch (error) { showNotice(error.message, true); }
}

async function initializePostsPage() {
  if (!identity) identity = await getOrCreateIdentity();
  const account = $("account-id");
  const author = $("author-name");
  if (account) account.textContent = shortAuthor(identity.author);
  if (author) author.textContent = identity.displayName || shortAuthor(identity.author);
  $("post-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("post-content");
    const content = input.value.trim();
    if (!content) return;
    const button = $("publish-post");
    button.disabled = true;
    try {
      const post = await signPost(identity, content, identity.displayName || "");
      const result = await network.publishPost(post);
      input.value = "";
      showNotice(result.sent
        ? "Your post was saved and sent to " + result.sent + " connected peer(s)."
        : "Your post was saved on this device. It will be shared when peers connect.");
    } catch (error) {
      showNotice(error.message || "Could not publish your post.", true);
    } finally {
      button.disabled = false;
    }
  });
}

async function renderTimeline() {
  const root = $("posts");
  if (!root) return;
  root.replaceChildren();
  try {
    const posts = await listPosts();
    let shown = 0;
    for (const post of posts) {
      const { verifyPost } = await import("./identity.js");
      if (!(await verifyPost(post))) continue;
      const article = document.createElement("article");
      const meta = document.createElement("div");
      const author = document.createElement("strong");
      const date = document.createElement("time");
      const body = document.createElement("p");
      article.className = "post";
      meta.className = "post-meta";
      author.textContent = post.displayName || shortAuthor(post.author);
      date.dateTime = new Date(post.createdAt).toISOString();
      date.textContent = new Date(post.createdAt).toLocaleString();
      meta.append(author, date);
      body.className = "post-content";
      body.textContent = post.content;
      article.append(meta, body);
      root.append(article);
      shown++;
    }
    if (!shown) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No posts yet. Write the first one.";
      root.append(empty);
    }
  } catch (error) {
    showNotice(error.message || "Could not load the timeline.", true);
  }
}

function initializeTimelinePage() {
  $("refresh-timeline")?.addEventListener("click", renderTimeline);
  renderTimeline();
}

async function initializePage() {
  const path = location.pathname.toLowerCase();
  if (path.endsWith("/settings.html")) await initializeSettingsPage();
  else if (path.endsWith("/posts.html")) await initializePostsPage();
  else if (path.endsWith("/tl.html")) initializeTimelinePage();
  else if (path.endsWith("/index.html") || path === new URL("./", location.href).pathname) setupConsentPage();
  updateNetworkStatus();
}

async function navigate(url, addHistory = true) {
  const targetUrl = new URL(url, location.href);
  if (isProtectedPath(targetUrl.pathname) && !hasTermsConsent()) {
    location.href = new URL("./", location.href).href;
    return;
  }
  if (navigationBusy) return;
  navigationBusy = true;
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) throw new Error("Could not load that page.");
    const html = await response.text();
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const nextMain = parsed.querySelector("main");
    const currentMain = document.querySelector("main");
    if (!nextMain || !currentMain) {
      location.href = url;
      return;
    }
    currentMain.innerHTML = nextMain.innerHTML;
    document.title = parsed.title || "Vocula";
    const nextTagline = parsed.querySelector(".tagline");
    const currentTagline = document.querySelector(".tagline");
    if (nextTagline && currentTagline) currentTagline.textContent = nextTagline.textContent;
    const nextFooter = parsed.querySelector("footer");
    const currentFooter = document.querySelector("footer");
    if (nextFooter && currentFooter) currentFooter.innerHTML = nextFooter.innerHTML;
    if (addHistory) history.pushState({}, "", url);
    await initializePage();
    window.scrollTo(0, 0);
  } catch (error) {
    showNotice(error.message || "Navigation failed.", true);
  } finally {
    navigationBusy = false;
  }
}

document.addEventListener("click", event => {
  const link = event.target.closest("a[href]");
  if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      link.target || link.hasAttribute("download")) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) return;
  const base = new URL("./", location.href);
  if (!url.pathname.startsWith(base.pathname)) return;
  const isAppPage = url.pathname === base.pathname ||
    url.pathname.endsWith("/index.html") ||
    ["/posts.html", "/tl.html", "/settings.html", "/terms.html"].some(suffix => url.pathname.endsWith(suffix));
  if (!isAppPage) return;
  if (isProtectedPath(url.pathname) && !hasTermsConsent()) {
    event.preventDefault();
    location.href = new URL("./", location.href).href;
    return;
  }
  event.preventDefault();
  if (url.pathname === location.pathname && url.search === location.search) return;
  navigate(url.href);
});

window.addEventListener("popstate", () => {
  if (isProtectedPath(location.pathname) && !hasTermsConsent()) {
    location.replace(new URL("./", location.href).href);
    return;
  }
  navigate(location.href, false);
});

network.addEventListener("notice", event => showNotice(event.detail.message, event.detail.error));
network.addEventListener("status", updateNetworkStatus);
network.addEventListener("peers", renderPeerList);
network.addEventListener("chat", event => showMessage(event.detail.text, event.detail.sender));
network.addEventListener("post", () => {
  if ($("posts")) renderTimeline();
});

async function boot() {
  const path = location.pathname.toLowerCase();
  if (isProtectedPath(path) && !hasTermsConsent()) {
    location.replace(new URL("./", location.href).href);
    return;
  }
  if (path.endsWith("/terms.html")) return;
  if (path.endsWith("/index.html") || path === new URL("./", location.href).pathname) {
    setupConsentPage();
    return;
  }
  if (hasTermsConsent()) {
    await startNetwork();
    await initializePage();
  }
}
boot().catch(error => showNotice(error.message || "Vocula could not start.", true));
