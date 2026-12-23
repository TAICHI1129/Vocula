const DB_NAME="vocula", DB_VERSION=2;
let database;
function openDatabase(){
 if(database)return database;
 database=new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB_NAME,DB_VERSION);
  request.onupgradeneeded=()=>{
   const db=request.result;
   if(!db.objectStoreNames.contains("meta"))db.createObjectStore("meta");
   if(!db.objectStoreNames.contains("peers"))db.createObjectStore("peers",{keyPath:"id"});
   if(!db.objectStoreNames.contains("posts"))db.createObjectStore("posts",{keyPath:"id"});
  };
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 return database;
}
export async function getOrCreateNodeId(){
 const db=await openDatabase();
 const old=await new Promise((resolve,reject)=>{
  const r=db.transaction("meta","readonly").objectStore("meta").get("nodeId");
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
 if(old)return old;
 const id=crypto.randomUUID();
 await new Promise((resolve,reject)=>{
  const tx=db.transaction("meta","readwrite");tx.objectStore("meta").put(id,"nodeId");
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
 });
 return id;
}
export async function getIdentityRecord(){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const r=db.transaction("meta","readonly").objectStore("meta").get("identity");
  r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);
 });
}
export async function saveIdentityRecord(record){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("meta","readwrite");tx.objectStore("meta").put(record,"identity");
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
 });
}
export async function savePeer(peer){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("peers","readwrite");
  tx.objectStore("peers").put({...peer,lastSeen:Date.now()});
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
 });
}
export async function listPeers(){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const r=db.transaction("peers","readonly").objectStore("peers").getAll();
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
}
export async function savePost(post){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("posts","readwrite"),store=tx.objectStore("posts");
  const r=store.get(post.id);let inserted=false;
  r.onsuccess=()=>{if(!r.result){store.add(post);inserted=true;}};
  tx.oncomplete=()=>resolve(inserted);
  tx.onerror=()=>reject(tx.error);
  tx.onabort=()=>reject(tx.error||new Error("Could not save post."));
 });
}
export async function listPosts(){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const r=db.transaction("posts","readonly").objectStore("posts").getAll();
  r.onsuccess=()=>resolve(r.result.sort((a,b)=>b.createdAt-a.createdAt));
  r.onerror=()=>reject(r.error);
 });
}
