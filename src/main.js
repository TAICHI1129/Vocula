import {getOrCreateNodeId,savePeer,listPeers,savePost,listPosts,saveIdentityRecord} from "./storage.js";
import {PeerManager} from "./peer-manager.js";
import {createPeerExchange,validatePeerExchange} from "./pex.js";
import {getOrCreateIdentity,signPost,verifyPost,shortAuthor,createEncryptedBackup,restoreEncryptedBackup} from "./identity.js";

const $=id=>document.getElementById(id);
let nodeId,manager,identity,knownPeers=[];
const relayRoutes=new Map(),seenOffers=new Set();
const nodeIdElement=$("node-id"),statusElement=$("connection-status");
const localSignal=$("local-signal"),remoteSignal=$("remote-signal");
const messagesElement=$("messages"),peerListElement=$("peer-list"),postsElement=$("posts");

function setStatus(text,connected=false){statusElement.textContent=text;statusElement.classList.toggle("connected",connected);}
function updateConnectionStatus(){
 const count=manager?.connected().length||0;
 $("connected-count").textContent=String(count);
 setStatus(count?`Connected to ${count}`:"Not connected",count>0);
}
function showMessage(text,sender="Vocula"){
 messagesElement.querySelector(".muted")?.remove();
 const item=document.createElement("div"),label=document.createElement("small"),body=document.createElement("div");
 item.className="message";label.textContent=sender;body.textContent=text;item.append(label,body);
 messagesElement.append(item);messagesElement.scrollTop=messagesElement.scrollHeight;
}
function showNotice(text,kind="info"){
 const notice=document.createElement("p");notice.className=kind==="error"?"notice error":"notice";
 notice.textContent=text;$("notices").prepend(notice);
 while($("notices").children.length>4)$("notices").lastElementChild.remove();
}
async function renderPeers(){
 knownPeers=await listPeers();$("peer-count").textContent=String(knownPeers.length);peerListElement.replaceChildren();
 if(!knownPeers.length){const li=document.createElement("li");li.className="muted";li.textContent="No peers discovered yet. Connect to someone to get started.";peerListElement.append(li);return;}
 for(const known of knownPeers){
  const li=document.createElement("li"),label=document.createElement("span");
  const connected=manager?.get(known.id)?.channel?.readyState==="open";
  label.textContent=known.id+(connected?" · Connected":"");li.append(label);
  if(known.id!==nodeId&&!connected){
   const button=document.createElement("button");button.type="button";button.className="secondary compact";button.textContent="Connect";
   button.addEventListener("click",()=>{$("target-node-id").value=known.id;$("connect-introduced").click();});
   li.append(" ",button);
  }
  peerListElement.append(li);
 }
}
async function rememberRemote(id,introducedBy="direct"){if(!id||id===nodeId)return;await savePeer({id,introducedBy});await renderPeers();}
function renderPost(post,prepend=true){
 if(postsElement.querySelector(`[data-post-id="${CSS.escape(post.id)}"]`))return;
 postsElement.querySelector(".empty-state")?.remove();
 const article=document.createElement("article"),meta=document.createElement("div");
 article.className="post";article.dataset.postId=post.id;meta.className="post-meta";
 const author=document.createElement("span"),date=document.createElement("time"),content=document.createElement("p");
 author.textContent=`By ${shortAuthor(post.author)}`;date.dateTime=new Date(post.createdAt).toISOString();
 date.textContent=new Date(post.createdAt).toLocaleString();meta.append(author,date);
 content.className="post-content";content.textContent=post.content;article.append(meta,content);
 if(prepend)postsElement.prepend(article);else postsElement.append(article);
}
async function loadPosts(){
 postsElement.replaceChildren();const posts=await listPosts();
 if(!posts.length){const empty=document.createElement("p");empty.className="muted empty-state";empty.textContent="No posts yet. Write the first one.";postsElement.append(empty);return;}
 for(const post of posts)renderPost(post,false);
}
async function acceptIncomingPost(post,incomingPeerId){
 if(!(await verifyPost(post))){showNotice("An invalid post was rejected.","error");return;}
 if(!(await savePost(post)))return;
 renderPost(post);manager.broadcast({type:"post",post},incomingPeerId);
}
function setupPeer(instance){
 instance.addEventListener("state",()=>{updateConnectionStatus();renderPeers();});
 instance.addEventListener("open",async()=>{
  updateConnectionStatus();
  if(instance.remoteNodeId){
   await rememberRemote(instance.remoteNodeId);
   try{instance.send(createPeerExchange(nodeId,knownPeers.filter(item=>item.id!==instance.remoteNodeId)));}catch{}
  }
  try{const recent=(await listPosts()).slice(0,100);if(recent.length)instance.send({type:"post-sync",posts:recent});}catch{}
  showNotice("A peer connected successfully.");
 });
 instance.addEventListener("close",()=>{updateConnectionStatus();renderPeers();});
 instance.addEventListener("message",async event=>{
  const message=event.detail;
  if(message.type==="chat"&&typeof message.text==="string")showMessage(message.text,message.from||"Peer");
  else if(message.type==="pex"){
   try{const found=validatePeerExchange(message,nodeId);for(const item of found)await rememberRemote(item.id,item.introducedBy);showNotice(`Discovered ${found.length} peer(s).`);}
   catch{showNotice("A peer sent an invalid discovery message.","error");}
  }else if(message.type==="signal-relay")await handleRelayedSignal(message,instance.remoteNodeId);
  else if(message.type==="post")await acceptIncomingPost(message.post,instance.remoteNodeId);
  else if(message.type==="post-sync"&&Array.isArray(message.posts)){for(const post of message.posts.slice(0,100))await acceptIncomingPost(post,instance.remoteNodeId);}
 });
 instance.addEventListener("error",()=>showNotice("A connection error occurred.","error"));
}
function sendThrough(peerId,payload){
 const peer=manager.get(peerId);if(!peer||peer.channel?.readyState!=="open")return false;
 try{peer.send(payload);return true;}catch{return false;}
}
function relayToAll(payload){const sent=manager.broadcast(payload);if(!sent)throw new Error("There are no connected peers to forward this request.");return sent;}
async function handleRelayedSignal(message,incomingPeerId){
 if(message.protocol!=="vocula"||message.version!==1||typeof message.from!=="string"||typeof message.to!=="string"||
  typeof message.requestId!=="string"||!["offer","answer"].includes(message.kind)||!message.payload||
  !Number.isInteger(message.hops)||message.hops<0)return;
 if(message.to===nodeId){
  if(message.kind==="offer"){
   try{
    const {signal}=await manager.acceptOffer(message.payload);
    const reply={protocol:"vocula",version:1,type:"signal-relay",kind:"answer",from:nodeId,to:message.from,requestId:message.requestId,hops:8,payload:signal};
    if(!sendThrough(incomingPeerId,reply))showNotice("Could not return the connection response.","error");
   }catch(error){showNotice(error.message,"error");}
  }else{
   try{await manager.acceptAnswer(message.payload);showNotice("A peer introduction was completed.");}
   catch(error){showNotice(error.message,"error");}
  }
  return;
 }
 if(message.hops<=0)return;
 if(message.kind==="offer"){
  if(seenOffers.has(message.requestId))return;
  seenOffers.add(message.requestId);if(seenOffers.size>5000)seenOffers.delete(seenOffers.values().next().value);
  relayRoutes.set(message.requestId,incomingPeerId);if(relayRoutes.size>5000)relayRoutes.delete(relayRoutes.keys().next().value);
  const forwarded={...message,hops:message.hops-1},direct=manager.get(message.to);
  if(direct?.channel?.readyState==="open")sendThrough(message.to,forwarded);
  else for(const peer of manager.connected())if(peer.remoteNodeId!==incomingPeerId)sendThrough(peer.remoteNodeId,forwarded);
 }else{
  const route=relayRoutes.get(message.requestId);
  if(route){sendThrough(route,{...message,hops:message.hops-1});relayRoutes.delete(message.requestId);}
  else if(manager.get(message.to)?.channel?.readyState==="open")sendThrough(message.to,{...message,hops:message.hops-1});
 }
}
$("create-offer").addEventListener("click",async()=>{
 try{const {signal}=await manager.createOffer();localSignal.value=JSON.stringify(signal);$("pairing-help").textContent="Copy this code and send it to the person you want to connect with.";setStatus("Waiting for response");}
 catch(error){showNotice(error.message,"error");}
});
$("accept-offer").addEventListener("click",async()=>{
 try{
  const signal=JSON.parse(remoteSignal.value);if(signal.protocol!=="vocula-webrtc-v1"||signal.type!=="offer")throw new Error("That connection code is not valid.");
  const {signal:answer}=await manager.acceptOffer(signal);localSignal.value=JSON.stringify(answer);await rememberRemote(signal.from);
  $("pairing-help").textContent="Send this reply code back to the person who shared the first code.";setStatus("Response ready");
 }catch(error){showNotice(error.message||"Could not process the connection code.","error");}
});
$("accept-answer").addEventListener("click",async()=>{
 try{const signal=JSON.parse(remoteSignal.value);await manager.acceptAnswer(signal);await rememberRemote(signal.from);setStatus("Connecting...");$("pairing-help").textContent="The connection is being established. This may take a moment.";}
 catch(error){showNotice(error.message||"Could not process the reply code.","error");}
});
$("copy-signal").addEventListener("click",async()=>{
 if(!localSignal.value)return;
 try{await navigator.clipboard.writeText(localSignal.value);$("copy-signal").textContent="Copied";}
 catch{localSignal.select();document.execCommand("copy");$("copy-signal").textContent="Copy the selected code";}
});
$("connect-introduced").addEventListener("click",async()=>{
 const targetId=$("target-node-id").value.trim();if(!targetId||targetId===nodeId){showNotice("Enter a valid peer ID.","error");return;}
 try{
  const {signal}=await manager.createOffer(targetId),requestId=crypto.randomUUID();
  relayToAll({protocol:"vocula",version:1,type:"signal-relay",kind:"offer",from:nodeId,to:targetId,requestId,hops:8,payload:signal});
  await rememberRemote(targetId,"introduced");showNotice("Connection request forwarded through the network.");
 }catch(error){showNotice(error.message,"error");}
});
$("message-form").addEventListener("submit",event=>{
 event.preventDefault();const input=$("message-input"),text=input.value.trim();if(!text)return;
 const sent=manager.broadcast({type:"chat",from:nodeId,text,sentAt:Date.now()});
 if(!sent){showNotice("Connect to a peer before sending a message.","error");return;}
 showMessage(text,"You");input.value="";
});
$("post-form").addEventListener("submit",async event=>{
 event.preventDefault();const input=$("post-content"),content=input.value.trim();if(!content)return;
 const button=$("publish-post");button.disabled=true;
 try{
  const post=await signPost(identity,content);await savePost(post);renderPost(post);
  const sent=manager.broadcast({type:"post",post});
  showNotice(sent?`Your signed post was shared with ${sent} connected peer(s).`:"Your post was saved on this device. It will be shared when peers connect.");
  input.value="";
 }catch(error){showNotice(error.message||"Could not publish your post.","error");}
 finally{button.disabled=false;}
});
$("refresh-peers").addEventListener("click",renderPeers);
$("export-backup").addEventListener("click",async()=>{
 const password=$("backup-password").value,confirmation=$("backup-confirm").value;
 if(password.length<12){showNotice("Use a backup password with at least 12 characters.","error");return;}
 if(password!==confirmation){showNotice("The passwords do not match.","error");return;}
 try{const backup=await createEncryptedBackup(identity,password),blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="vocula-account-backup.json";link.click();URL.revokeObjectURL(url);showNotice("Encrypted account backup downloaded. Keep the file and password safe.");
 }catch(error){showNotice(error.message||"Could not create the backup.","error");}
});
$("restore-backup").addEventListener("click",async()=>{
 const file=$("restore-file").files[0],password=$("restore-password").value;
 if(!file||!password){showNotice("Choose a backup file and enter its password.","error");return;}
 try{const restored=await restoreEncryptedBackup(JSON.parse(await file.text()));
 if(!confirm("Restore this account and replace the identity currently stored in this browser?"))return;
 await saveIdentityRecord(restored);identity=restored;$("account-id").textContent=shortAuthor(identity.author);
 showNotice("Account identity restored. Your posts and peer list were kept.");
 }catch(error){showNotice(error.message||"Could not restore this backup.","error");}
});
async function initialize(){
 if(!("RTCPeerConnection"in window)||!("indexedDB"in window)||!("crypto"in window)||!crypto.subtle){
  setStatus("Unsupported browser");showNotice("This browser does not support the features Vocula needs.","error");return;
 }
 nodeId=await getOrCreateNodeId();identity=await getOrCreateIdentity();
 nodeIdElement.textContent=nodeId;$("account-id").textContent=shortAuthor(identity.author);
 manager=new PeerManager(nodeId,setupPeer);await Promise.all([renderPeers(),loadPosts()]);
 try{
  const response=await fetch("./nodes.json",{cache:"no-store"});
  if(response.ok){const bootstrap=await response.json();if(bootstrap.version===1&&Array.isArray(bootstrap.nodes)){
   for(const item of bootstrap.nodes)if(typeof item.id==="string"&&item.id!==nodeId)await savePeer({id:item.id,source:"bootstrap"});
   await renderPeers();
  }}
 }catch{showNotice("The initial peer list could not be loaded.","error");}
 setStatus("Not connected");updateConnectionStatus();
}
initialize().catch(error=>{setStatus("Startup error");showNotice(error.message||"Vocula could not start.","error");});
