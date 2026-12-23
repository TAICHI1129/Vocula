# Vocula

Vocula is an experimental peer-to-peer social network built for static hosting.

## Current prototype

- JavaScript ES modules
- WebRTC RTCDataChannel for direct peer communication
- Manual SDP exchange for initial pairing
- IndexedDB for a persistent local node ID and known peer IDs
- Preliminary PEX messages for exchanging peer identifiers
- A manually maintained nodes.json bootstrap list

## Enable GitHub Pages

Open repository Settings, then Pages. Select Deploy from a branch, choose main and the root folder, and save.

## First connection

1. On device A, select Create connection offer and copy the generated JSON.
2. On device B, paste it into the remote-signal field and select Accept offer and create answer.
3. Copy the answer generated on device B.
4. On device A, paste the answer and select Accept answer and connect.
5. Once the data channel opens, send a test message.

The first handshake is manual because WebRTC requires signaling information to be exchanged before a direct connection can be established. GitHub Pages only hosts static files; it does not provide a live signaling service.

## Limitations

- PEX currently exchanges and stores peer identifiers only. It does not yet establish connections to introduced peers.
- A peer ID is not a network address and cannot be used by itself to open a WebRTC connection.
- Automatic PEX introductions require a signaling design that forwards offers and answers through already-connected peers, or another mutually reachable signaling path.
- The configured public STUN server helps with ICE address discovery but does not guarantee connectivity through every NAT or firewall. Some networks require a TURN relay.
- Bootstrap entries are peer identifiers, not live connection endpoints. The bootstrap list is currently empty.

This is an early transport prototype, not a production-ready secure social network. Do not use it to send sensitive information.
