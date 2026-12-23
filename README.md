# Vocula

Vocula is an experimental peer-to-peer social network distributed as a static web application. The repository contains the client application; there is no application server.

> **Development status:** This is an early prototype. The transport, identity, and post features need testing across real browsers and networks. Do not use it for sensitive or important information.

## For users

Open the GitHub Pages site in a modern browser. The landing page introduces the project. Use the page navigation to create posts (posts.html), read the timeline (tl.html), manage your account and peer connections (settings.html), or read the Terms of Use (terms.html).

The landing page and Terms of Use are accessible before agreement. The application pages are locked until the user checks the agreement box and accepts the current Terms of Use. Acceptance is stored locally in the browser using localStorage and is versioned; clearing browser site data removes the saved agreement. Direct access to protected page URLs is also blocked until acceptance. The shared application controller preserves WebRTC connections during internal navigation.

To connect for the first time, exchange connection codes:
1. One person creates a connection code and shares it.
2. The other person pastes the code and creates a reply code.
3. The first person pastes the reply and completes the connection.

Once connected, peers can exchange peer IDs and forward connection introductions. An introduction only works when a currently connected path reaches the destination.

## Developer setup

No build step or package installation is required. The application uses native browser APIs and JavaScript ES modules.

For local testing, serve the repository root through a local HTTP server. Do not open index.html as a file URL: ES modules, IndexedDB, and Web Crypto require a secure context or localhost. GitHub Pages provides HTTPS.

### Repository layout

| Path | Responsibility |
|---|---|
| index.html | Landing page and application entry point |
| posts.html | Post composition |
| tl.html | Timeline |
| settings.html | Account, backup, peer connections, and messages |
| terms.html | Terms of Use |
| src/app.js | Shared UI controller, page initialization, and in-app navigation |
| src/network.js | P2P network lifecycle, peer routing, post distribution, and chat |
| src/peer.js | One WebRTC connection and its RTCDataChannel |
| src/peer-manager.js | Multiple peer connections and broadcast |
| src/pex.js | Peer Exchange message creation and validation |
| src/storage.js | IndexedDB schema and persistence |
| src/identity.js | Local identity, backup, post signing, and signature verification |
| src/main.js | Legacy settings-page controller; not loaded by the current pages |
| src/home.js | Legacy account settings controller; not loaded by the current pages |
| src/posts.js | Legacy post composer; not loaded by the current pages |
| src/tl.js | Legacy timeline renderer; not loaded by the current pages |
| style.css | Responsive presentation |
| nodes.json | Optional static bootstrap peer-ID list |

### Browser APIs

- WebRTC: RTCPeerConnection and RTCDataChannel provide direct peer transport.
- STUN: a public STUN server helps discover ICE candidates.
- IndexedDB: stores the node ID, account key record, known peers, and posts.
- Web Crypto: creates an ECDSA P-256 key pair, derives an account fingerprint, and signs and verifies posts.
- ES modules: modules are loaded directly by the browser.
- History API and Fetch: internal page navigation replaces the main page content without unloading the application document.

## Terms acceptance

The current terms version is recorded in `src/app.js` as `2026-12-24`. The acceptance record is stored in localStorage under `vocula_terms_acceptance`, including the accepted version and timestamp. When the terms are materially revised, update `TERMS_VERSION` so users must review and accept the new version. No acceptance data is sent to a server.

## Page and connection lifecycle

The shared src/app.js controller intercepts internal Vocula navigation links, fetches the destination HTML, and replaces the main content without a full document navigation. The VoculaNetwork instance in src/network.js remains alive while users move between the landing page, post composer, timeline, settings, and terms pages. The network therefore works from the post and timeline pages as well as Settings.

This is an in-page solution, not a background service. Refreshing the page, closing the tab, leaving the site, navigating to an external page, browser shutdown, or browser suspension can still interrupt connections. Users must keep the Vocula tab open and active for reliable participation.

The post composer signs and stores posts locally, then broadcasts new posts to currently connected peers. The timeline reads locally stored posts and refreshes when verified posts arrive. On peer connection, the client exchanges peer information and sends a bounded catch-up batch of recent posts.

## Network design

### Peer connections

Each VoculaPeer owns one RTCPeerConnection and one data channel. PeerManager stores connections by remote node ID. The first connection is established by manually exchanging SDP/ICE JSON because the project does not operate a central signaling server.

### Peer Exchange

A PEX message contains the sender's node ID and a bounded list of known peer IDs. Peer IDs are identifiers, not network addresses. PEX alone cannot connect to a newly discovered peer.

### Relayed signaling

A node sends a signaling envelope through existing peers. It includes protocol version, offer/answer kind, source and destination IDs, request ID, hop limit, and WebRTC signaling payload. Intermediate peers forward offers and remember the incoming peer for the request. The destination returns its answer through that reverse route.

This is best-effort routing over currently connected links, not a general routing protocol. A destination must be reachable through the connected peer graph. The first network connection still requires manual code exchange. ICE gathering is completed before codes are shared; trickle ICE is not implemented.

STUN does not solve every NAT or firewall configuration. Some networks require TURN, which this project does not provide. Browsers may suspend connections when tabs are inactive.

## Account identity and signed posts

The account is created locally using ECDSA on the P-256 curve. The public JWK is included in each post. The account ID is the SHA-256 fingerprint of a canonicalized public JWK. The optional display name is separate from the account ID and can be changed without changing the cryptographic identity. New posts include the display name in the signed content, so the name shown on a post is covered by its signature.

A post contains:
- id: unique post ID
- author: public-key fingerprint
- displayName: optional, signed display name
- publicKey: public JWK
- content: plain-text post body
- createdAt: Unix timestamp in milliseconds
- signature: Base64-encoded ECDSA signature over the canonical post fields

Incoming posts are verified by deriving the author fingerprint and checking the signature before storage. New valid posts are saved in IndexedDB and forwarded to directly connected peers. When a peer connects, the node also sends its 100 most recent saved posts as a catch-up batch. Duplicate post IDs are ignored. This bounded catch-up is not a complete replication guarantee.

New accounts use an extractable ECDSA P-256 key pair so the user can explicitly export an encrypted backup. The key is stored in IndexedDB; the encrypted backup is downloaded as a separate file. Restored keys are imported as non-extractable. Backup encryption uses PBKDF2-HMAC-SHA-256 (310,000 iterations) and AES-256-GCM; the password is never transmitted or stored by the application. The encrypted backup includes the account display name. Keep both the backup file and password safe.

Restoring replaces the local account identity but preserves posts and peer records. This is a basic portability mechanism, not a secure hardware-backed vault.

## Post message format

```json
{
  "type": "post",
  "post": {
    "id": "uuid",
    "author": "sha256-public-key-fingerprint",
    "publicKey": { "kty": "EC", "crv": "P-256" },
    "content": "Hello, Vocula!",
    "createdAt": 1790000000000,
    "signature": "base64-signature"
  }
}
```

The public JWK contains additional curve parameters; the example is abbreviated.

## IndexedDB schema

Database: vocula, schema version 2.

| Object store | Key | Contents |
|---|---|---|
| meta | arbitrary string | node ID and identity record |
| peers | id | known peer IDs and last-seen metadata |
| posts | id | verified signed posts |

Schema upgrades add stores without deleting existing node IDs or known peers.

## Security and privacy

- Posts are signed, not encrypted. Recipients can read their contents.
- Public keys and account fingerprints are public identifiers.
- The private key is stored locally as a CryptoKey. Encrypted backups are created only when the user explicitly exports one.
- A valid signature proves control of the signing key, not a real-world identity.
- There is no mature spam, moderation, rate-limit, or denial-of-service protection.
- Do not publish passwords, secrets, addresses, or other sensitive information.

## Terms of Use

The user-facing terms are published in terms.html. They address eligibility and parental consent, user content, prohibited conduct, peer-to-peer replication, privacy, availability, liability, Japanese governing law, and agreed jurisdiction in Tokyo. The terms are a project template and should receive qualified Japanese legal review before public or commercial operation.

## GitHub Pages deployment

1. Open repository Settings → Pages.
2. Choose Deploy from a branch.
3. Select branch main and folder /(root).
4. Save and wait for deployment.

GitHub Pages distributes static files. It does not execute backend code and is not a signaling server.

## Known limitations and next steps

- Improve peer routing and connection recovery.
- Test WebRTC across browsers, mobile devices, NATs, and firewalls.
- Add stronger validation, rate limits, and abuse controls.
- Design post retention and replication policies.
- Add key rotation and account recovery.

## License

No license has been declared. Do not assume that the code is available for reuse under an open-source license.
