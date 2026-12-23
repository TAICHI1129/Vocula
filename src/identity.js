import { getIdentityRecord, saveIdentityRecord } from "./storage.js";
const encoder=new TextEncoder(),decoder=new TextDecoder(),BACKUP_ITERATIONS=310000;
function toBase64(bytes){let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary);}
function fromBase64(value){const binary=atob(value);return Uint8Array.from(binary,c=>c.charCodeAt(0));}
function canonicalPost(post){const fields=[post.id,post.author,post.publicKey,post.content,post.createdAt];if(Object.prototype.hasOwnProperty.call(post,"displayName"))fields.splice(2,0,post.displayName);return JSON.stringify(fields);}
function canonicalPublicKey(jwk){return JSON.stringify({crv:jwk.crv,ext:jwk.ext,key_ops:jwk.key_ops,kty:jwk.kty,x:jwk.x,y:jwk.y});}
async function fingerprint(jwk){const hash=await crypto.subtle.digest("SHA-256",encoder.encode(canonicalPublicKey(jwk)));return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");}
export async function getOrCreateIdentity(){
 const existing=await getIdentityRecord();if(existing?.privateKey&&existing?.publicKey&&existing?.author)return existing;
 const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]),publicKey=await crypto.subtle.exportKey("jwk",pair.publicKey);
 const record={privateKey:pair.privateKey,publicKey,author:await fingerprint(publicKey),createdAt:Date.now()};await saveIdentityRecord(record);return record;
}
export async function signPost(identity,content,displayName=""){
 const post={id:crypto.randomUUID(),author:identity.author,displayName:String(displayName).slice(0,40),publicKey:identity.publicKey,content:content.trim(),createdAt:Date.now()};
 const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},identity.privateKey,encoder.encode(canonicalPost(post)));
 return {...post,signature:toBase64(new Uint8Array(signature))};
}
export async function verifyPost(post){
 try{
  if(!post||typeof post.id!=="string"||typeof post.author!=="string"||(post.displayName!==undefined&&(typeof post.displayName!=="string"||post.displayName.length>40))||typeof post.content!=="string"||!post.content.trim()||post.content.length>5000||!Number.isFinite(post.createdAt)||typeof post.signature!=="string"||!post.publicKey||post.publicKey.kty!=="EC"||post.publicKey.crv!=="P-256")return false;
  if(await fingerprint(post.publicKey)!==post.author)return false;
  const key=await crypto.subtle.importKey("jwk",post.publicKey,{name:"ECDSA",namedCurve:"P-256"},true,["verify"]),{signature,...unsigned}=post;
  return await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,fromBase64(signature),encoder.encode(canonicalPost(unsigned)));
 }catch{return false;}
}
export async function createEncryptedBackup(identity,password){
 if(!identity?.privateKey?.extractable)throw new Error("This account was created by an older version and its private key cannot be exported. A backup cannot be made for this identity.");
 const privateKey=await crypto.subtle.exportKey("jwk",identity.privateKey),salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const material=await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveKey"]);
 const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:BACKUP_ITERATIONS,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt"]);
 const plain=encoder.encode(JSON.stringify({version:1,author:identity.author,displayName:identity.displayName||"",publicKey:identity.publicKey,privateKey,createdAt:identity.createdAt}));
 const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plain);
 return {format:"vocula-encrypted-account-backup",version:1,kdf:"PBKDF2-SHA-256",iterations:BACKUP_ITERATIONS,cipher:"AES-256-GCM",salt:toBase64(salt),iv:toBase64(iv),ciphertext:toBase64(new Uint8Array(ciphertext))};
}
export async function restoreEncryptedBackup(backup,password){
 if(backup?.format!=="vocula-encrypted-account-backup"||backup.version!==1||backup.kdf!=="PBKDF2-SHA-256"||backup.cipher!=="AES-256-GCM"||backup.iterations!==BACKUP_ITERATIONS)throw new Error("This is not a supported Vocula backup file.");
 try{
  const material=await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveKey"]);
  const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:fromBase64(backup.salt),iterations:BACKUP_ITERATIONS,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["decrypt"]);
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromBase64(backup.iv)},key,fromBase64(backup.ciphertext)),data=JSON.parse(decoder.decode(clear));
  if(data.version!==1||typeof data.author!=="string"||await fingerprint(data.publicKey)!==data.author)throw new Error("The backup identity is invalid.");
  const privateKey=await crypto.subtle.importKey("jwk",data.privateKey,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]),publicKey=await crypto.subtle.importKey("jwk",data.publicKey,{name:"ECDSA",namedCurve:"P-256"},true,["verify"]),challenge=encoder.encode("Vocula account backup verification");
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},privateKey,challenge);
  if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},publicKey,signature,challenge))throw new Error("The backup key pair does not match.");
  return {privateKey,publicKey:data.publicKey,author:data.author,displayName:typeof data.displayName==="string"?data.displayName.slice(0,40):"",createdAt:data.createdAt||Date.now()};
 }catch(error){if(error.message?.includes("backup"))throw error;throw new Error("Could not decrypt the backup. Check the file and password.");}
}
export function shortAuthor(author){return typeof author==="string"?author.slice(0,12):"Unknown author";}
