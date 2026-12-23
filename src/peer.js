const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
export class VoculaPeer extends EventTarget {
  constructor(nodeId) {
    super();
    this.nodeId = nodeId;
    this.remoteNodeId = null;
    this.connection = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.channel = null;
    this.connection.onconnectionstatechange = () => this.dispatchEvent(new CustomEvent("state", { detail: this.connection.connectionState }));
    this.connection.ondatachannel = event => this.attachChannel(event.channel);
  }
  attachChannel(channel) {
    this.channel = channel;
    channel.onopen = () => this.dispatchEvent(new Event("open"));
    channel.onclose = () => this.dispatchEvent(new Event("close"));
    channel.onerror = event => this.dispatchEvent(new CustomEvent("error", { detail: event }));
    channel.onmessage = event => {
      try { this.dispatchEvent(new CustomEvent("message", { detail: JSON.parse(event.data) })); }
      catch { this.dispatchEvent(new CustomEvent("error", { detail: new Error("Invalid message") })); }
    };
  }
  async createOffer() {
    this.attachChannel(this.connection.createDataChannel("vocula-v1"));
    const offer = await this.connection.createOffer();
    await this.connection.setLocalDescription(offer);
    await this.waitForIceGathering();
    return { protocol: "vocula-webrtc-v1", type: "offer", from: this.nodeId, description: this.connection.localDescription };
  }
  async acceptOffer(signal) {
    this.remoteNodeId = signal.from;
    await this.connection.setRemoteDescription(signal.description);
    const answer = await this.connection.createAnswer();
    await this.connection.setLocalDescription(answer);
    await this.waitForIceGathering();
    return { protocol: "vocula-webrtc-v1", type: "answer", from: this.nodeId, to: signal.from, description: this.connection.localDescription };
  }
  async acceptAnswer(signal) {
    if (signal.protocol !== "vocula-webrtc-v1" || signal.type !== "answer") throw new Error("This is not a valid Vocula response.");
    await this.connection.setRemoteDescription(signal.description);
    this.remoteNodeId = signal.from;
  }
  waitForIceGathering() {
    if (this.connection.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(new Error("Timed out while gathering connection candidates.")); }, 20000);
      const check = () => { if (this.connection.iceGatheringState === "complete") { cleanup(); resolve(); } };
      const cleanup = () => { clearTimeout(timeout); this.connection.removeEventListener("icegatheringstatechange", check); };
      this.connection.addEventListener("icegatheringstatechange", check);
      check();
    });
  }
  send(payload) {
    if (!this.channel || this.channel.readyState !== "open") throw new Error("The connection is not ready.");
    this.channel.send(JSON.stringify(payload));
  }
  close() { this.channel?.close(); this.connection.close(); }
}
