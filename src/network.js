import { getOrCreateNodeId, savePeer, listPeers, savePost, listPosts } from "./storage.js";
import { PeerManager } from "./peer-manager.js";
import { createPeerExchange, validatePeerExchange } from "./pex.js";
import { verifyPost } from "./identity.js";

export class VoculaNetwork extends EventTarget {
  constructor() {
    super();
    this.nodeId = null;
    this.manager = null;
    this.relayRoutes = new Map();
    this.seenOffers = new Set();
    this.started = false;
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async start() {
    if (this.started) return;
    if (!("RTCPeerConnection" in window) || !("indexedDB" in window) || !crypto.subtle) {
      throw new Error("This browser does not support the features Vocula needs.");
    }
    this.nodeId = await getOrCreateNodeId();
    this.manager = new PeerManager(this.nodeId, peer => this.setupPeer(peer));
    this.started = true;
    try {
      const response = await fetch("./nodes.json", { cache: "no-store" });
      if (response.ok) {
        const bootstrap = await response.json();
        if (bootstrap.version === 1 && Array.isArray(bootstrap.nodes)) {
          for (const item of bootstrap.nodes) {
            if (typeof item.id === "string" && item.id !== this.nodeId) {
              await savePeer({ id: item.id, source: "bootstrap" });
            }
          }
        }
      }
    } catch {
      this.emit("notice", { message: "The initial peer list could not be loaded." });
    }
    this.emit("ready", { nodeId: this.nodeId });
    this.emitStatus();
    this.emitPeers();
  }

  emitStatus() {
    this.emit("status", { count: this.manager ? this.manager.connected().length : 0 });
  }

  async emitPeers() {
    this.emit("peers", { peers: await listPeers(), connected: this.manager ? this.manager.connected().map(p => p.remoteNodeId) : [] });
  }

  async rememberRemote(id, introducedBy = "direct") {
    if (!id || id === this.nodeId) return;
    await savePeer({ id, introducedBy });
    await this.emitPeers();
  }

  async acceptIncomingPost(post, incomingPeerId) {
    if (!(await verifyPost(post))) {
      this.emit("notice", { message: "An invalid post was rejected.", error: true });
      return;
    }
    const inserted = await savePost(post);
    if (!inserted) return;
    this.manager.broadcast({ type: "post", post }, incomingPeerId);
    this.emit("post", { post });
  }

  setupPeer(instance) {
    instance.addEventListener("state", () => {
      this.emitStatus();
      this.emitPeers();
    });
    instance.addEventListener("open", async () => {
      this.emitStatus();
      if (instance.remoteNodeId) {
        await this.rememberRemote(instance.remoteNodeId);
        const known = await listPeers();
        try {
          instance.send(createPeerExchange(this.nodeId, known.filter(item => item.id !== instance.remoteNodeId)));
        } catch {}
      }
      try {
        const recent = (await listPosts()).slice(0, 100);
        if (recent.length) instance.send({ type: "post-sync", posts: recent });
      } catch {}
      this.emit("notice", { message: "A peer connected successfully." });
    });
    instance.addEventListener("close", () => {
      this.emitStatus();
      this.emitPeers();
    });
    instance.addEventListener("message", async event => {
      const message = event.detail;
      if (message.type === "chat" && typeof message.text === "string") {
        this.emit("chat", { text: message.text, sender: message.from || "Peer" });
      } else if (message.type === "pex") {
        try {
          const found = validatePeerExchange(message, this.nodeId);
          for (const item of found) await this.rememberRemote(item.id, item.introducedBy);
          this.emit("notice", { message: "Discovered " + found.length + " peer(s)." });
        } catch {
          this.emit("notice", { message: "A peer sent an invalid discovery message.", error: true });
        }
      } else if (message.type === "signal-relay") {
        await this.handleRelayedSignal(message, instance.remoteNodeId);
      } else if (message.type === "post") {
        await this.acceptIncomingPost(message.post, instance.remoteNodeId);
      } else if (message.type === "post-sync" && Array.isArray(message.posts)) {
        for (const post of message.posts.slice(0, 100)) await this.acceptIncomingPost(post, instance.remoteNodeId);
      }
    });
    instance.addEventListener("error", () => this.emit("notice", { message: "A connection error occurred.", error: true }));
  }

  sendThrough(peerId, payload) {
    const peer = this.manager.get(peerId);
    if (!peer || peer.channel?.readyState !== "open") return false;
    try { peer.send(payload); return true; } catch { return false; }
  }

  async handleRelayedSignal(message, incomingPeerId) {
    if (message.protocol !== "vocula" || message.version !== 1 ||
        typeof message.from !== "string" || typeof message.to !== "string" ||
        typeof message.requestId !== "string" || !["offer", "answer"].includes(message.kind) ||
        !message.payload || !Number.isInteger(message.hops) || message.hops < 0) return;
    if (message.to === this.nodeId) {
      if (message.kind === "offer") {
        try {
          const result = await this.manager.acceptOffer(message.payload);
          const reply = { protocol: "vocula", version: 1, type: "signal-relay", kind: "answer",
            from: this.nodeId, to: message.from, requestId: message.requestId, hops: 8, payload: result.signal };
          if (!this.sendThrough(incomingPeerId, reply)) this.emit("notice", { message: "Could not return the connection response.", error: true });
        } catch (error) {
          this.emit("notice", { message: error.message, error: true });
        }
      } else {
        try {
          await this.manager.acceptAnswer(message.payload);
          this.emit("notice", { message: "A peer introduction was completed." });
        } catch (error) {
          this.emit("notice", { message: error.message, error: true });
        }
      }
      return;
    }
    if (message.hops <= 0) return;
    if (message.kind === "offer") {
      if (this.seenOffers.has(message.requestId)) return;
      this.seenOffers.add(message.requestId);
      if (this.seenOffers.size > 5000) this.seenOffers.delete(this.seenOffers.values().next().value);
      this.relayRoutes.set(message.requestId, incomingPeerId);
      if (this.relayRoutes.size > 5000) this.relayRoutes.delete(this.relayRoutes.keys().next().value);
      const forwarded = { ...message, hops: message.hops - 1 };
      const direct = this.manager.get(message.to);
      if (direct?.channel?.readyState === "open") this.sendThrough(message.to, forwarded);
      else {
        for (const peer of this.manager.connected()) {
          if (peer.remoteNodeId !== incomingPeerId) this.sendThrough(peer.remoteNodeId, forwarded);
        }
      }
    } else {
      const route = this.relayRoutes.get(message.requestId);
      if (route) {
        this.sendThrough(route, { ...message, hops: message.hops - 1 });
        this.relayRoutes.delete(message.requestId);
      } else if (this.manager.get(message.to)?.channel?.readyState === "open") {
        this.sendThrough(message.to, { ...message, hops: message.hops - 1 });
      }
    }
  }

  async createOffer() {
    const result = await this.manager.createOffer();
    return result.signal;
  }

  async acceptOffer(signal) {
    if (signal.protocol !== "vocula-webrtc-v1" || signal.type !== "offer") {
      throw new Error("That connection code is not valid.");
    }
    const result = await this.manager.acceptOffer(signal);
    await this.rememberRemote(signal.from);
    return result.signal;
  }

  async acceptAnswer(signal) {
    await this.manager.acceptAnswer(signal);
    await this.rememberRemote(signal.from);
  }

  async connectIntroduced(targetId) {
    if (!targetId || targetId === this.nodeId) throw new Error("Enter a valid peer ID.");
    const result = await this.manager.createOffer(targetId);
    const requestId = crypto.randomUUID();
    const sent = this.manager.broadcast({
      protocol: "vocula", version: 1, type: "signal-relay", kind: "offer",
      from: this.nodeId, to: targetId, requestId, hops: 8, payload: result.signal
    });
    if (!sent) throw new Error("There are no connected peers to forward this request.");
    await this.rememberRemote(targetId, "introduced");
  }

  sendChat(text) {
    const sent = this.manager.broadcast({ type: "chat", from: this.nodeId, text, sentAt: Date.now() });
    if (!sent) throw new Error("Connect to a peer before sending a message.");
  }

  async publishPost(post) {
    const inserted = await savePost(post);
    if (inserted) {
      const sent = this.manager.broadcast({ type: "post", post });
      this.emit("post", { post });
      return { inserted, sent };
    }
    return { inserted: false, sent: 0 };
  }

  isConnected(id) {
    return this.manager?.get(id)?.channel?.readyState === "open";
  }

  connectedCount() {
    return this.manager ? this.manager.connected().length : 0;
  }
}
