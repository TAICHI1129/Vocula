import { VoculaPeer } from "./peer.js";

export class PeerManager {
  constructor(nodeId, onPeer = () => {}) {
    this.nodeId = nodeId;
    this.onPeer = onPeer;
    this.peers = new Map();
    this.pending = new Set();
  }

  add(peer, key = peer.remoteNodeId || `pending-${crypto.randomUUID()}`) {
    if (peer.remoteNodeId && this.peers.has(peer.remoteNodeId)) {
      peer.close();
      return this.peers.get(peer.remoteNodeId);
    }
    this.peers.set(key, peer);
    if (!peer.remoteNodeId) this.pending.add(peer);
    this.onPeer(peer);
    return peer;
  }

  get(id) { return this.peers.get(id); }

  has(id) {
    const peer = this.peers.get(id);
    return Boolean(peer && !["closed", "failed"].includes(peer.connection.connectionState));
  }

  connected() {
    return [...new Set(this.peers.values())].filter(peer =>
      peer.channel?.readyState === "open" && peer.remoteNodeId
    );
  }

  async createOffer(remoteNodeId = null) {
    if (remoteNodeId && this.has(remoteNodeId)) {
      throw new Error("You are already connected to this peer.");
    }
    const peer = new VoculaPeer(this.nodeId);
    this.add(peer, remoteNodeId || undefined);
    const signal = await peer.createOffer();
    return { peer, signal };
  }

  async acceptOffer(signal) {
    if (this.has(signal.from)) throw new Error("You are already connected to this peer.");
    const peer = new VoculaPeer(this.nodeId);
    this.add(peer, signal.from);
    const answer = await peer.acceptOffer(signal);
    this.pending.delete(peer);
    return { peer, signal: answer };
  }

  async acceptAnswer(signal) {
    if (signal.protocol !== "vocula-webrtc-v1" || signal.type !== "answer" ||
        typeof signal.from !== "string") {
      throw new Error("This is not a valid Vocula response.");
    }
    let peer = this.peers.get(signal.from);
    if (!peer) {
      peer = [...this.pending][0];
      if (!peer) throw new Error("There is no pending connection request for this response.");
      for (const [key, value] of this.peers) {
        if (value === peer) this.peers.delete(key);
      }
      this.pending.delete(peer);
      peer.remoteNodeId = signal.from;
      this.peers.set(signal.from, peer);
    }
    await peer.acceptAnswer(signal);
    this.pending.delete(peer);
    return peer;
  }

  send(id, payload) {
    const peer = this.peers.get(id);
    if (!peer) throw new Error("There is no connection to that peer.");
    peer.send(payload);
  }

  broadcast(payload, exceptId = null) {
    let sent = 0;
    for (const peer of this.connected()) {
      if (peer.remoteNodeId === exceptId) continue;
      try { peer.send(payload); sent++; } catch {}
    }
    return sent;
  }

  close(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.close();
    this.peers.delete(id);
    this.pending.delete(peer);
  }
}
