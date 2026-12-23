import { getIdentityRecord, saveIdentityRecord } from "./storage.js";

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function canonicalPost(post) {
  return JSON.stringify([
    post.id,
    post.author,
    post.publicKey,
    post.content,
    post.createdAt
  ]);
}

export async function getOrCreateIdentity() {
  const existing = await getIdentityRecord();
  if (existing?.privateKey && existing?.publicKey && existing?.author) return existing;

  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const fingerprint = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(publicKey))
  );
  const author = [...new Uint8Array(fingerprint)]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");

  const record = { privateKey: pair.privateKey, publicKey, author, createdAt: Date.now() };
  await saveIdentityRecord(record);
  return record;
}

export async function signPost(identity, content) {
  const post = {
    id: crypto.randomUUID(),
    author: identity.author,
    publicKey: identity.publicKey,
    content: content.trim(),
    createdAt: Date.now()
  };
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    identity.privateKey,
    new TextEncoder().encode(canonicalPost(post))
  );
  return { ...post, signature: toBase64(new Uint8Array(signature)) };
}

export async function verifyPost(post) {
  try {
    if (!post || typeof post.id !== "string" ||
        typeof post.author !== "string" || typeof post.content !== "string" ||
        !post.content.trim() || post.content.length > 5000 ||
        !Number.isFinite(post.createdAt) || typeof post.signature !== "string" ||
        !post.publicKey || post.publicKey.kty !== "EC" ||
        post.publicKey.crv !== "P-256") return false;

    const fingerprint = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(post.publicKey))
    );
    const author = [...new Uint8Array(fingerprint)]
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
    if (author !== post.author) return false;

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      post.publicKey,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"]
    );
    const { signature, ...unsigned } = post;
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      fromBase64(signature),
      new TextEncoder().encode(canonicalPost(unsigned))
    );
  } catch {
    return false;
  }
}

export function shortAuthor(author) {
  return typeof author === "string" ? author.slice(0, 12) : "Unknown author";
}
