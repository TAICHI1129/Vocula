# Vocula

Vocula is an experimental peer-to-peer social network built for static hosting.

## Current transport prototype

- JavaScript ES modules
- WebRTC RTCDataChannel for direct peer communication
- Multiple simultaneous peer connections managed by `PeerManager`
- Manual SDP exchange for the first connection
- PEX for exchanging known peer identifiers
- P2P-routed signaling introductions through connected peers
- IndexedDB for a persistent local node ID and known peer IDs
- A manually maintained `nodes.json` bootstrap list

## Enable GitHub Pages

Open repository Settings, then Pages. Select Deploy from a branch, choose main and the root folder, and save.

## First connection

1. On device A, select **手動接続オファーを作成** and copy the generated JSON.
2. On device B, paste it into the remote-signal field and select **オファーを受け取って応答**.
3. Copy the answer generated on device B.
4. On device A, paste the answer and select **応答を受け取って接続**.
5. Repeat to connect a bridge node to another part of the network.

## Introducing another node

A node that is already connected to the network can enter a known node ID under **紹介されたノードへ接続**. Vocula creates a WebRTC offer addressed to that node and sends a signaling envelope through connected peers. Intermediate peers remember the incoming route for that request and forward the offer. The destination returns its answer through the reverse route.

The signaling envelope has a request ID, source and destination node IDs, a message kind, a hop limit, and the WebRTC signaling payload. Duplicate offers are discarded to reduce loops. Any connected peer can forward an introduction; no dedicated signaling server is required.

## Current limitations

- Introductions only work when a path of currently connected peers can carry the signaling messages.
- The implementation uses complete ICE gathering in the signaling payload. It does not yet implement trickle ICE.
- A node ID is an identity label, not a routable network address.
- The first connection still requires manual SDP exchange.
- The public STUN server does not guarantee connectivity through every NAT or firewall. Some networks require a TURN relay.
- Bootstrap entries are peer identifiers, not live connection endpoints. The bootstrap list is currently empty.
- Messages are broadcast only to directly connected peers. General multi-hop message propagation and durable post replication are later stages.
- This prototype has not been independently browser-tested across multiple devices and networks.

This is an early transport prototype, not a production-ready secure social network. Do not use it to send sensitive information.
