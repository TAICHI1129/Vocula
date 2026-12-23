export const PEX_VERSION = 1;
export function createPeerExchange(nodeId, peers) {
  return { protocol: "vocula", version: PEX_VERSION, type: "pex", from: nodeId,
    peers: peers.filter(peer => peer.id && peer.id !== nodeId).slice(0, 50).map(peer => ({ id: peer.id })) };
}
export function validatePeerExchange(message, ownNodeId) {
  if (!message || message.protocol !== "vocula" || message.version !== PEX_VERSION ||
      message.type !== "pex" || typeof message.from !== "string" || !Array.isArray(message.peers)) {
    throw new Error("Invalid peer discovery message.");
  }
  return message.peers.filter(peer => peer && typeof peer.id === "string" &&
    peer.id !== ownNodeId && peer.id !== message.from).slice(0, 50)
    .map(peer => ({ id: peer.id, introducedBy: message.from }));
}
