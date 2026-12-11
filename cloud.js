/* 가족 서버(Supabase) 연결 — 설정이 비어 있으면 아무것도 하지 않음 */
(function(){
'use strict';
var C = window.FAMILY_CONFIG || {}, sb = null, BUCKET = 'photos';
function loadScript(src){
  return new Promise(function(ok){ var t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = ok; document.head.appendChild(t); });
}
var KEY = 'sb-' + String(C.url||'').replace(/^https?:\/\//,'').split('.')[0] + '-auth-token';
function hasStored(){ try{ return !!localStorage.getItem(KEY); }catch(e){ return false; } }
function storedUser(){ try{ var j = JSON.parse(localStorage.getItem(KEY)||'null'); return j && (j.user || (j.currentSession && j.currentSession.user)) || null; }catch(e){ return null; } }
/* 로그인 기억 예비 사본(IndexedDB) — 휴대폰이 저장 칸 하나를 지워도 다시 로그인하지 않게 */
function bakDb(){ return new Promise(function(ok){ try{ var r = indexedDB.open('fam-auth', 1); r.onupgradeneeded = function(){ r.result.createObjectStore('kv'); }; r.onsuccess = function(){ ok(r.result); }; r.onerror = function(){ ok(null); }; }catch(e){ ok(null); } }); }
async function bakGet(){ var db = await bakDb(); if(!db) return null; return new Promise(function(ok){ try{ var q = db.transaction('kv').objectStore('kv').get('t'); q.onsuccess = function(){ ok(q.result||null); }; q.onerror = function(){ ok(null); }; }catch(e){ ok(null); } }); }
async function bakSet(v){ var db = await bakDb(); if(!db) return; return new Promise(function(ok){ try{ var t = db.transaction('kv','readwrite'), o = t.objectStore('kv'); if(v) o.put(v,'t'); else o.delete('t'); t.oncomplete = ok; t.onerror = ok; }catch(e){ ok(); } }); }
var Cloud = {
  on: false, user: null,
  init: async function(){
    if(!C.url || !C.anonKey) return false;
    if(!window.supabase) await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js');
    if(!window.supabase) return false;
    /* 로그인 기억이 지워졌으면 예비 사본에서 되살림 */
    try{ if(!localStorage.getItem(KEY)){ var b = await bakGet(); if(b) localStorage.setItem(KEY, b); } }catch(e){}
    try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist(); }catch(e){}
    Cloud.recovery = /type=recovery/.test(location.hash||'');
    sb = window.supabase.createClient(C.url, C.anonKey, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true, storageKey:KEY}});
    Cloud.on = true;
    sb.auth.onAuthStateChange(function(ev, s){
      if(ev==='PASSWORD_RECOVERY') Cloud.recovery = true;
      setTimeout(function(){
        try{
          if(s){ var v = localStorage.getItem(KEY); if(v) bakSet(v); }
          else if(ev==='SIGNED_OUT') bakSet(null);
        }catch(e){}
      }, 0);
    });
    /* 휴대폰이 막 켜져 인터넷이 느리면 바로 로그인 화면으로 보내지 않고 몇 번 더 해 봄 */
    var s = null;
    for(var i=0;i<3;i++){
      try{ s = (await sb.auth.getSession()).data.session; }catch(e){ s = null; }
      if(s || !hasStored()) break;
      await new Promise(function(ok){ setTimeout(ok, 1500); });
    }
    Cloud.user = s ? s.user : null;
    Cloud.stale = false;
    /* 그래도 안 되면(인터넷 끊김) 기억해 둔 로그인으로 들어가고, 인터넷이 돌아오면 다시 연결 */
    if(!s && hasStored()){ Cloud.user = storedUser(); Cloud.stale = !!Cloud.user; }
    return true;
  },
  retry: async function(){
    if(!sb || !Cloud.stale) return false;
    try{ var s = (await sb.auth.getSession()).data.session; if(s){ Cloud.user = s.user; Cloud.stale = false; return true; } }catch(e){}
    if(!hasStored()){ Cloud.user = null; Cloud.stale = false; }
    return false;
  },
  /* 비밀번호를 잊었을 때: 가족 계정 메일로 새 비밀번호 정하기 링크 보내기 */
  sendReset: async function(email){
    var r = await sb.auth.resetPasswordForEmail(email, {redirectTo: location.origin + location.pathname});
    if(r.error) throw r.error;
    try{ localStorage.setItem('fam-email', email); }catch(e){}
  },
  /* 메일 링크로 들어온 뒤 새 비밀번호 정하기 (본인이 직접 입력) */
  setPassword: async function(pw){
    var r = await sb.auth.updateUser({password: pw});
    if(r.error) throw r.error;
    Cloud.recovery = false;
    var s = (await sb.auth.getSession()).data.session; Cloud.user = s ? s.user : Cloud.user;
    try{ history.replaceState(null, '', location.pathname); }catch(e){}
  },
  /* 처음부터 다시: 이 기기의 로그인 정보만 지움 (서버 가족 자료·사진은 그대로) */
  resetLocal: async function(){
    try{ if(sb) await sb.auth.signOut({scope:'local'}); }catch(e){}
    try{ localStorage.removeItem(KEY); }catch(e){}
    await bakSet(null);
    try{ sessionStorage.clear(); }catch(e){}
    Cloud.user = null; Cloud.stale = false;
  },
  login: async function(email, pw){
    var r = await sb.auth.signInWithPassword({email: email, password: pw});
    if(r.error) throw r.error;
    Cloud.user = r.data.user; Cloud.stale = false;
    try{ localStorage.setItem('fam-email', email); }catch(e){}
  },
  logout: async function(){ await sb.auth.signOut(); Cloud.user = null; Cloud.stale = false; try{ localStorage.removeItem(KEY); }catch(e){} await bakSet(null); },
  fetchAll: async function(){
    var all = [], from = 0;
    for(;;){
      var r = await sb.from('family_kv').select('k,v').range(from, from+999);
      if(r.error) throw r.error;
      all = all.concat(r.data);
      if(r.data.length < 1000) return all;
      from += 1000;
    }
  },
  upsert: async function(rows){
    if(!rows.length) return;
    var now = new Date().toISOString();
    var r = await sb.from('family_kv').upsert(rows.map(function(x){ return {k:x.k, v:x.v, updated_at:now}; }));
    if(r.error) throw r.error;
  },
  remove: async function(keys){
    if(!keys.length) return;
    var r = await sb.from('family_kv').delete().in('k', keys);
    if(r.error) throw r.error;
  },
  listen: function(cb){
    sb.channel('family_kv').on('postgres_changes', {event:'*', schema:'public', table:'family_kv'}, cb).subscribe();
  },
  photos: async function(){
    var r = await sb.storage.from(BUCKET).list('', {limit:500, sortBy:{column:'name', order:'asc'}});
    if(r.error) throw r.error;
    var names = r.data.map(function(x){ return x.name; }).filter(function(n){ return /\.jpe?g$/i.test(n); });
    if(!names.length) return [];
    var s = await sb.storage.from(BUCKET).createSignedUrls(names, 60*60*24);
    if(s.error) throw s.error;
    return s.data.map(function(x, i){ return {name:names[i], url:x.signedUrl}; });
  },
  upload: async function(name, blob){
    var r = await sb.storage.from(BUCKET).upload(name, blob, {contentType:'image/jpeg', upsert:true});
    if(r.error) throw r.error;
  },
  signed: async function(name){
    var r = await sb.storage.from(BUCKET).createSignedUrl(name, 60*60*24);
    if(r.error) throw r.error;
    return r.data.signedUrl;
  },
  /* 휴대폰 알림(웹 푸시): 이 휴대폰 알림 주소 저장 · 가족에게 알림 보내기 */
  savePush: async function(sub, member){
    var j = sub.toJSON ? sub.toJSON() : sub;
    var r = await sb.from('family_push').upsert({endpoint:j.endpoint, sub:j, member:member||'', updated_at:new Date().toISOString()});
    if(r.error) throw r.error;
  },
  notify: async function(payload){
    var r = await sb.functions.invoke('fam-push', {body: payload});
    if(r.error) throw r.error;
    return r.data;
  },
  removePhoto: async function(name){
    var r = await sb.storage.from(BUCKET).remove([name]);
    if(r.error) throw r.error;
  }
};
window.Cloud = Cloud;
})();
