import { getOrCreateNodeId, savePeer, listPeers } from "./storage.js";
import { VoculaPeer } from "./peer.js";
import { createPeerExchange, validatePeerExchange } from "./pex.js";
const $ = id => document.getElementById(id);
const nodeIdElement = $("node-id"), statusElement = $("connection-status");
const localSignal = $("local-signal"), remoteSignal = $("remote-signal");
const messagesElement = $("messages"), peerListElement = $("peer-list");
let nodeId, peer, knownPeers = [];
function setStatus(text, connected = false) {
  statusElement.textContent = text;
  statusElement.classList.toggle("connected", connected);
}
function showMessage(text, sender = "Vocula") {
  messagesElement.querySelector(".muted")?.remove();
  const item = document.createElement("div"); item.className = "message";
  const label = document.createElement("small"); label.textContent = sender;
  const body = document.createElement("div"); body.textContent = text;
  item.append(label, body); messagesElement.append(item);
  messagesElement.scrollTop = messagesElement.scrollHeight;
}
async function renderPeers() {
  knownPeers = await listPeers();
  $("peer-count").textContent = String(knownPeers.length);
  peerListElement.replaceChildren();
  if (!knownPeers.length) {
    const li = document.createElement("li"); li.className = "muted";
    li.textContent = "ノードはまだありません。"; peerListElement.append(li); return;
  }
  for (const known of knownPeers) {
    const li = document.createElement("li"); li.textContent = known.id; peerListElement.append(li);
  }
}
async function rememberRemote(id, introducedBy = "direct") {
  if (!id || id === nodeId) return;
  await savePeer({ id, introducedBy }); await renderPeers();
}
async function sendPex() {
  if (peer?.channel?.readyState === "open") peer.send(createPeerExchange(nodeId, knownPeers));
}
function replacePeer() {
  peer?.close(); peer = new VoculaPeer(nodeId); setupPeer(peer);
}
function setupPeer(instance) {
  instance.addEventListener("state", event => {
    const state = event.detail;
    if (state === "connected") setStatus("接続済み", true);
    else if (state === "connecting") setStatus("接続中...");
    else if (["failed", "disconnected", "closed"].includes(state)) setStatus("未接続");
  });
  instance.addEventListener("open", async () => {
    setStatus("接続済み", true);
    if (instance.remoteNodeId) await rememberRemote(instance.remoteNodeId);
    showMessage("P2P接続が確立しました。", "SYSTEM"); await sendPex();
  });
  instance.addEventListener("message", async event => {
    const message = event.detail;
    if (message.type === "chat" && typeof message.text === "string") showMessage(message.text, message.from || "Peer");
    else if (message.type === "pex") {
      try {
        const introduced = validatePeerExchange(message, nodeId);
        for (const item of introduced) await rememberRemote(item.id, item.introducedBy);
        showMessage(`PEX: ${introduced.length}件のノードIDを受信しました。`, "SYSTEM");
      } catch (error) { showMessage(error.message, "SYSTEM"); }
    }
  });
  instance.addEventListener("error", () => showMessage("通信チャンネルでエラーが発生しました。", "SYSTEM"));
}
$("create-offer").addEventListener("click", async () => {
  try {
    replacePeer(); const signal = await peer.createOffer();
    localSignal.value = JSON.stringify(signal); setStatus("応答待ち");
    $("pairing-help").textContent = "このオファーを相手に送り、相手が応答を作成したら、その応答を下の欄に貼ってください。";
  } catch (error) { showMessage(error.message, "ERROR"); }
});
$("accept-offer").addEventListener("click", async () => {
  try {
    const signal = JSON.parse(remoteSignal.value);
    if (signal.protocol !== "vocula-webrtc-v1" || signal.type !== "offer") throw new Error("有効なVoculaオファーではありません。");
    replacePeer(); const answer = await peer.acceptOffer(signal);
    localSignal.value = JSON.stringify(answer); await rememberRemote(signal.from);
    $("pairing-help").textContent = "応答を相手に返してください。相手側で接続が完了すると通信できます。";
    setStatus("応答を作成しました");
  } catch (error) { showMessage(error.message || "オファーを処理できませんでした。", "ERROR"); }
});
$("accept-answer").addEventListener("click", async () => {
  try {
    const signal = JSON.parse(remoteSignal.value);
    await peer.acceptAnswer(signal); await rememberRemote(signal.from);
    setStatus("接続処理中..."); $("pairing-help").textContent = "ICE接続が成立するまで少し待ってください。";
  } catch (error) { showMessage(error.message || "応答を処理できませんでした。", "ERROR"); }
});
$("copy-signal").addEventListener("click", async () => {
  if (!localSignal.value) return;
  try { await navigator.clipboard.writeText(localSignal.value); $("copy-signal").textContent = "コピーしました"; }
  catch { localSignal.select(); document.execCommand("copy"); }
});
$("message-form").addEventListener("submit", event => {
  event.preventDefault(); const input = $("message-input"), text = input.value.trim();
  if (!text) return;
  try { peer.send({ type: "chat", from: nodeId, text, sentAt: Date.now() }); showMessage(text, "自分"); input.value = ""; }
  catch (error) { showMessage(error.message, "SYSTEM"); }
});
$("refresh-peers").addEventListener("click", renderPeers);
async function initialize() {
  if (!("RTCPeerConnection" in window) || !("indexedDB" in window)) {
    setStatus("非対応ブラウザ"); showMessage("このブラウザは必要な機能に対応していません。", "ERROR"); return;
  }
  nodeId = await getOrCreateNodeId(); nodeIdElement.textContent = nodeId; await renderPeers();
  try {
    const response = await fetch("./nodes.json", { cache: "no-store" });
    if (response.ok) {
      const bootstrap = await response.json();
      if (bootstrap.version === 1 && Array.isArray(bootstrap.nodes)) {
        for (const item of bootstrap.nodes) if (typeof item.id === "string" && item.id !== nodeId) await savePeer({ id: item.id, source: "bootstrap" });
        await renderPeers();
      }
    }
  } catch { showMessage("初期ノード一覧を読み込めませんでした。", "SYSTEM"); }
  setStatus("未接続");
}
initialize().catch(error => { setStatus("初期化エラー"); showMessage(error.message, "ERROR"); });
