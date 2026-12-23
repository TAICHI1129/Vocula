import { getOrCreateNodeId, savePeer, listPeers } from "./storage.js";
import { PeerManager } from "./peer-manager.js";
import { createPeerExchange, validatePeerExchange } from "./pex.js";

const $ = id => document.getElementById(id);
const nodeIdElement = $("node-id");
const statusElement = $("connection-status");
const localSignal = $("local-signal");
const remoteSignal = $("remote-signal");
const messagesElement = $("messages");
const peerListElement = $("peer-list");

let nodeId;
let manager;
let knownPeers = [];
const relayRoutes = new Map();
const seenOffers = new Set();

function setStatus(text, connected = false) {
  statusElement.textContent = text;
  statusElement.classList.toggle("connected", connected);
}

function updateConnectionStatus() {
  const count = manager?.connected().length || 0;
  $("connected-count").textContent = String(count);
  if (count) setStatus(`接続済み (${count})`, true);
  else setStatus("未接続");
}

function showMessage(text, sender = "Vocula") {
  messagesElement.querySelector(".muted")?.remove();
  const item = document.createElement("div");
  item.className = "message";
  const label = document.createElement("small");
  label.textContent = sender;
  const body = document.createElement("div");
  body.textContent = text;
  item.append(label, body);
  messagesElement.append(item);
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

async function renderPeers() {
  knownPeers = await listPeers();
  $("peer-count").textContent = String(knownPeers.length);
  peerListElement.replaceChildren();
  if (!knownPeers.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "ノードはまだありません。";
    peerListElement.append(li);
    return;
  }
  for (const known of knownPeers) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    const state = manager?.has(known.id) && manager.get(known.id)?.channel?.readyState === "open"
      ? " · 接続済み" : "";
    label.textContent = known.id + state;
    li.append(label);
    if (known.id !== nodeId && !manager?.has(known.id)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = "紹介経由で接続";
      button.addEventListener("click", () => {
        $("target-node-id").value = known.id;
        $("connect-introduced").click();
      });
      li.append(" ", button);
    }
    peerListElement.append(li);
  }
}

async function rememberRemote(id, introducedBy = "direct") {
  if (!id || id === nodeId) return;
  await savePeer({ id, introducedBy });
  await renderPeers();
}

function setupPeer(instance) {
  instance.addEventListener("state", () => {
    updateConnectionStatus();
    renderPeers();
  });
  instance.addEventListener("open", async () => {
    updateConnectionStatus();
    if (instance.remoteNodeId) {
      await rememberRemote(instance.remoteNodeId);
      try {
        instance.send(createPeerExchange(nodeId,
          knownPeers.filter(item => item.id !== instance.remoteNodeId)));
      } catch {}
    }
    showMessage(`${instance.remoteNodeId || "相手"} とP2P接続しました。`, "SYSTEM");
  });
  instance.addEventListener("close", updateConnectionStatus);
  instance.addEventListener("message", async event => {
    const message = event.detail;
    if (message.type === "chat" && typeof message.text === "string") {
      showMessage(message.text, message.from || "Peer");
    } else if (message.type === "pex") {
      try {
        const introduced = validatePeerExchange(message, nodeId);
        for (const item of introduced) await rememberRemote(item.id, item.introducedBy);
        showMessage(`PEX: ${introduced.length}件のノードIDを受信しました。`, "SYSTEM");
      } catch (error) {
        showMessage(error.message, "SYSTEM");
      }
    } else if (message.type === "signal-relay") {
      await handleRelayedSignal(message, instance.remoteNodeId);
    }
  });
  instance.addEventListener("error", () => showMessage("通信チャンネルでエラーが発生しました。", "SYSTEM"));
}

function sendThrough(peerId, payload) {
  const peer = manager.get(peerId);
  if (!peer || peer.channel?.readyState !== "open") return false;
  try {
    peer.send(payload);
    return true;
  } catch {
    return false;
  }
}

function relayToAll(payload) {
  const sent = manager.broadcast(payload);
  if (!sent) throw new Error("中継に使える接続済みノードがありません。");
  return sent;
}

async function handleRelayedSignal(message, incomingPeerId) {
  if (message.protocol !== "vocula" || message.version !== 1 ||
      typeof message.from !== "string" || typeof message.to !== "string" ||
      typeof message.requestId !== "string" || !["offer", "answer"].includes(message.kind) ||
      !message.payload || !Number.isInteger(message.hops) || message.hops < 0) {
    showMessage("不正な接続仲介メッセージを破棄しました。", "SYSTEM");
    return;
  }

  if (message.to === nodeId) {
    if (message.kind === "offer") {
      try {
        const { signal } = await manager.acceptOffer(message.payload);
        const reply = {
          protocol: "vocula", version: 1, type: "signal-relay",
          kind: "answer", from: nodeId, to: message.from,
          requestId: message.requestId, hops: 8, payload: signal
        };
        if (!sendThrough(incomingPeerId, reply)) {
          showMessage("接続応答を中継元へ返せませんでした。", "ERROR");
        }
      } catch (error) {
        showMessage(error.message, "ERROR");
      }
    } else {
      try {
        await manager.acceptAnswer(message.payload);
        showMessage(`${message.from} との接続応答を受信しました。`, "SYSTEM");
      } catch (error) {
        showMessage(error.message, "ERROR");
      }
    }
    return;
  }

  if (message.hops <= 0) return;

  if (message.kind === "offer") {
    if (seenOffers.has(message.requestId)) return;
    seenOffers.add(message.requestId);
    if (seenOffers.size > 5000) seenOffers.delete(seenOffers.values().next().value);
    relayRoutes.set(message.requestId, incomingPeerId);
    if (relayRoutes.size > 5000) relayRoutes.delete(relayRoutes.keys().next().value);
    const direct = manager.get(message.to);
    const forwarded = { ...message, hops: message.hops - 1 };
    if (direct?.channel?.readyState === "open") {
      sendThrough(message.to, forwarded);
    } else {
      for (const peer of manager.connected()) {
        if (peer.remoteNodeId !== incomingPeerId) {
          sendThrough(peer.remoteNodeId, forwarded);
        }
      }
    }
  } else {
    const route = relayRoutes.get(message.requestId);
    if (route) {
      sendThrough(route, { ...message, hops: message.hops - 1 });
      relayRoutes.delete(message.requestId);
    } else if (manager.get(message.to)?.channel?.readyState === "open") {
      sendThrough(message.to, { ...message, hops: message.hops - 1 });
    }
  }
}

$("create-offer").addEventListener("click", async () => {
  try {
    const { signal } = await manager.createOffer();
    localSignal.value = JSON.stringify(signal);
    setStatus("応答待ち");
    $("pairing-help").textContent = "このオファーを相手に送り、相手の応答を下の欄に貼ってください。";
  } catch (error) {
    showMessage(error.message, "ERROR");
  }
});

$("accept-offer").addEventListener("click", async () => {
  try {
    const signal = JSON.parse(remoteSignal.value);
    if (signal.protocol !== "vocula-webrtc-v1" || signal.type !== "offer") {
      throw new Error("有効なVoculaオファーではありません。");
    }
    const { signal: answer } = await manager.acceptOffer(signal);
    localSignal.value = JSON.stringify(answer);
    await rememberRemote(signal.from);
    $("pairing-help").textContent = "応答を相手に返してください。接続完了後、ほかのノードの紹介も中継できます。";
    setStatus("応答を作成しました");
  } catch (error) {
    showMessage(error.message || "オファーを処理できませんでした。", "ERROR");
  }
});

$("accept-answer").addEventListener("click", async () => {
  try {
    const signal = JSON.parse(remoteSignal.value);
    await manager.acceptAnswer(signal);
    await rememberRemote(signal.from);
    setStatus("接続処理中...");
    $("pairing-help").textContent = "ICE接続が成立するまで少し待ってください。";
  } catch (error) {
    showMessage(error.message || "応答を処理できませんでした。", "ERROR");
  }
});

$("copy-signal").addEventListener("click", async () => {
  if (!localSignal.value) return;
  try {
    await navigator.clipboard.writeText(localSignal.value);
    $("copy-signal").textContent = "コピーしました";
  } catch {
    localSignal.select();
    document.execCommand("copy");
  }
});

$("connect-introduced").addEventListener("click", async () => {
  const targetId = $("target-node-id").value.trim();
  if (!targetId || targetId === nodeId) {
    showMessage("接続先のノードIDを正しく入力してください。", "ERROR");
    return;
  }
  try {
    const { signal } = await manager.createOffer(targetId);
    const requestId = crypto.randomUUID();
    relayToAll({
      protocol: "vocula", version: 1, type: "signal-relay",
      kind: "offer", from: nodeId, to: targetId,
      requestId, hops: 8, payload: signal
    });
    await rememberRemote(targetId, "introduced");
    showMessage(`${targetId} への接続要求をネットワークへ中継しました。`, "SYSTEM");
  } catch (error) {
    showMessage(error.message, "ERROR");
  }
});

$("message-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("message-input");
  const text = input.value.trim();
  if (!text) return;
  const sent = manager.broadcast({
    type: "chat", from: nodeId, text, sentAt: Date.now()
  });
  if (!sent) {
    showMessage("送信先のノードがありません。", "SYSTEM");
    return;
  }
  showMessage(text, "自分");
  input.value = "";
});

$("refresh-peers").addEventListener("click", renderPeers);

async function initialize() {
  if (!("RTCPeerConnection" in window) || !("indexedDB" in window)) {
    setStatus("非対応ブラウザ");
    showMessage("このブラウザは必要な機能に対応していません。", "ERROR");
    return;
  }
  nodeId = await getOrCreateNodeId();
  nodeIdElement.textContent = nodeId;
  manager = new PeerManager(nodeId, setupPeer);
  await renderPeers();

  try {
    const response = await fetch("./nodes.json", { cache: "no-store" });
    if (response.ok) {
      const bootstrap = await response.json();
      if (bootstrap.version === 1 && Array.isArray(bootstrap.nodes)) {
        for (const item of bootstrap.nodes) {
          if (typeof item.id === "string" && item.id !== nodeId) {
            await savePeer({ id: item.id, source: "bootstrap" });
          }
        }
        await renderPeers();
      }
    }
  } catch {
    showMessage("初期ノード一覧を読み込めませんでした。", "SYSTEM");
  }
  setStatus("未接続");
  updateConnectionStatus();
}

initialize().catch(error => {
  setStatus("初期化エラー");
  showMessage(error.message, "ERROR");
});
