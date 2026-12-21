/* Sentence lab engine.
   The page holds no lesson content. bank.json beside it is encrypted (AES-GCM); the key is the part of
   the bookmark after "#", which browsers never send to the server.
   A bank has sessions. mode "check": no feedback, stops early. mode "lesson": feedback, explanations, retries. */
(function(){
"use strict";

var app=document.getElementById("app");
var BANK=null,INDEX={},store=null,SKEY="";
var ui={screen:"loading",sel:null,feedback:null,free:"",send:"idle",err:null};
var shownAt=0;

/* ---------- helpers ---------- */
function h(tag,attrs){
  var el=document.createElement(tag),k,v,i,c;
  if(attrs)for(k in attrs){v=attrs[k];
    if(v==null||v===false)continue;
    if(k==="class")el.className=v;
    else if(k==="text")el.textContent=v;
    else if(k.slice(0,2)==="on")el.addEventListener(k.slice(2),v);
    else el.setAttribute(k,v===true?"":v);}
  for(i=2;i<arguments.length;i++){c=arguments[i];
    if(c==null||c===false)continue;
    if(Array.isArray(c))c.forEach(function(x){if(x!=null&&x!==false)el.append(x)});
    else el.append(c);}
  return el;
}
function tokens(s){return s.split(" ")}
function clean(w){return w.replace(/[.,!?;:]/g,"")}
function stamp(d){return d.toISOString().replace(/[-:]/g,"").slice(0,15)}
function b64ToBytes(s){
  s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";
  var bin=atob(s),out=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
}
function show(nodes){app.replaceChildren.apply(app,nodes.filter(function(n){return n!=null&&n!==false}));try{window.scrollTo(0,0)}catch(e){}}

/* ---------- loading and unlocking the bank ---------- */
async function loadBank(){
  var keyStr=(location.hash||"").replace(/^#/,"").trim();
  if(!keyStr)throw {kind:"nokey"};
  if(!(window.crypto&&window.crypto.subtle))throw {kind:"insecure"};
  var res;
  try{res=await fetch("bank.json?t="+Date.now(),{cache:"no-store"})}catch(e){throw {kind:"offline"}}
  if(!res.ok)throw {kind:"offline"};
  var env=await res.json();
  try{
    var key=await crypto.subtle.importKey("raw",b64ToBytes(keyStr),{name:"AES-GCM"},false,["decrypt"]);
    var pt=await crypto.subtle.decrypt({name:"AES-GCM",iv:b64ToBytes(env.iv)},key,b64ToBytes(env.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }catch(e){throw {kind:"badkey"}}
}
function buildIndex(){
  INDEX={};
  BANK.sessions.forEach(function(s){(s.items||[]).forEach(function(it){
    INDEX[it.id]=it;
    if(it.retry){var r=it.retry;r.id=r.id||it.id+"~r";r.isRetry=true;
      if(!r.skill)r.skill=it.skill;if(!r.explain)r.explain=it.explain;if(!r.wrong)r.wrong={};
      INDEX[r.id]=r;}
  })});
}

/* ---------- what this browser remembers ---------- */
function loadStore(){
  try{var o=JSON.parse(localStorage.getItem(SKEY)||"{}");store=o&&typeof o==="object"?o:{}}catch(e){store={}}
  store.done=store.done||{};store.outbox=store.outbox||[];store.misses=store.misses||{};
}
function saveStore(){try{localStorage.setItem(SKEY,JSON.stringify(store))}catch(e){}}
function sessionById(id){for(var i=0;i<BANK.sessions.length;i++)if(BANK.sessions[i].id===id)return BANK.sessions[i];return null}
function nextSession(){for(var i=0;i<BANK.sessions.length;i++)if(!store.done[BANK.sessions[i].id])return BANK.sessions[i];return null}
function doneToday(){
  var t=new Date().toDateString(),k;
  for(k in store.done){try{if(new Date(store.done[k].at).toDateString()===t)return true}catch(e){}}
  return false;
}

/* ---------- sending results ---------- */
async function post(payload){
  if(!BANK.endpoint)return false;
  var body=JSON.stringify(payload),opt={method:"POST",body:body,headers:{"Content-Type":"text/plain;charset=utf-8"},referrerPolicy:"no-referrer"};
  try{
    var r=await fetch(BANK.endpoint,opt);
    if(r.ok){var t=await r.text();return t.trim()==="ok"}
    return false;
  }catch(e){
    /* The reply could not be read. Send once more without asking to read it; duplicates are removed later by id. */
    try{opt.mode="no-cors";await fetch(BANK.endpoint,opt);return true}catch(e2){return false}
  }
}
var flushing=false;
async function flush(){
  if(flushing)return;flushing=true;
  if(store.outbox.length){ui.send="sending";refreshStatus()}
  try{
    while(store.outbox.length){
      var ok=await post(store.outbox[0]);
      if(!ok)break;
      store.outbox.shift();saveStore();
    }
  }finally{flushing=false}
  ui.send=store.outbox.length?"kept":"sent";
  refreshStatus();
}
function statusText(){
  if(ui.send==="sending")return {t:"Saving your answers\u2026",c:"status"};
  if(ui.send==="kept"&&store.outbox.length)return {t:"Your answers are kept on this computer. They will be sent the next time this page opens.",c:"status"};
  if(ui.send==="sent")return {t:"Your answers are saved.",c:"status good"};
  return null;
}
function refreshStatus(){
  var el=document.getElementById("send-status");if(!el)return;
  var s=statusText();el.textContent=s?s.t:"";el.className=s?s.c:"status";
}
function statusNode(){var s=statusText();return h("p",{id:"send-status",class:s?s.c:"status",role:"status",text:s?s.t:""})}

/* ---------- grading (pure) ---------- */
function sameSet(a,b){if(a.length!==b.length)return false;return b.every(function(x){return a.indexOf(x)>=0})}
function grade(item,sel){
  if(sel==null)return false;
  if(item.type==="choice")return sel===item.answer;
  if(item.type==="tap")return item.accept.some(function(set){return sameSet(set,sel)});
  if(item.type==="sort")return sel.length===item.answer.length&&sel.every(function(b,i){return b===item.answer[i]});
  if(item.type==="build")return item.accept.indexOf(sel.map(function(i){return item.tiles[i]}).join(" "))>=0;
  return false;
}
function initSel(item){
  if(item.type==="choice")return null;
  if(item.type==="sort")return item.words.map(function(){return null});
  return [];
}
function isComplete(item,sel){
  if(item.type==="choice")return sel!=null;
  if(item.type==="tap")return sel.length>0;
  if(item.type==="sort")return sel.every(function(b){return b!=null});
  if(item.type==="build")return sel.length===item.tiles.length;
  return false;
}
function describe(item,sel){
  if(item.type==="choice")return {index:sel,text:item.options[sel]};
  if(item.type==="tap"){var t=tokens(item.sentence),s=sel.slice().sort(function(a,b){return a-b});
    return {indexes:s,words:s.map(function(i){return clean(t[i])})};}
  if(item.type==="sort")return {bins:sel.map(function(j){return item.bins[j]})};
  if(item.type==="build")return {text:sel.map(function(i){return item.tiles[i]}).join(" ")};
  return null;
}
function stepCorrect(records,step){return records.filter(function(r){return r.step===step&&r.correct}).length}
/* Check-in only: stop once two steps in a row have at most one right answer. */
function shouldStop(records,step){
  if(step==null||step<2)return false;
  return stepCorrect(records,step)<=1&&stepCorrect(records,step-1)<=1;
}
/* The explanation written for the exact wrong answer given, if there is one. */
function specificWrong(item,sel){
  var w=item.wrong;if(!w||sel==null)return null;
  if(item.type==="choice")return w[String(sel)]||null;
  if(item.type==="tap"){
    var t=tokens(item.sentence),right=item.accept[0];
    for(var i=0;i<sel.length;i++){if(right.indexOf(sel[i])<0){var k=clean(t[sel[i]]).toLowerCase();if(w[k])return w[k]}}
    return null;
  }
  if(item.type==="sort"){
    for(var j=0;j<item.words.length;j++){if(sel[j]!==item.answer[j]&&w[item.words[j]])return w[item.words[j]]}
    return null;
  }
  return null;
}
/* A different general explanation each time the same skill is missed. */
function pickExplain(item,prior){
  var ex=item.explain;if(!ex)return {text:null,idx:-1};
  if(typeof ex==="string")ex=[ex];
  if(!ex.length)return {text:null,idx:-1};
  var idx=prior%ex.length;
  return {text:ex[idx],idx:idx};
}

/* ---------- running a session ---------- */
function cur(){return store.cur}
function begin(session,resume){
  if(!resume||!store.cur||store.cur.sid!==session.id){
    store.cur={sid:session.id,startedAt:new Date().toISOString(),pos:0,
      queue:session.items.map(function(it){return it.id}),records:[],stopped:null,
      phase:session.teach&&session.teach.length?"teach":"items",teachIdx:0};
    saveStore();
  }
  ui.feedback=null;ui.free="";
  run();
}
function run(){
  var c=cur(),s=sessionById(c.sid);
  if(c.phase==="teach")return viewTeach(s);
  if(c.phase==="items"){
    if(c.pos>=c.queue.length){c.phase=s.mode==="lesson"?"summary":(s.free?"free":"end");saveStore();return run()}
    var item=INDEX[c.queue[c.pos]];
    if(!item){c.pos++;saveStore();return run()}
    ui.sel=initSel(item);ui.feedback=null;shownAt=performance.now();
    return viewQuestion(s,item);
  }
  if(c.phase==="summary")return viewSummary(s);
  if(c.phase==="free")return viewFree(s);
  return finish(null);
}
function submit(idk){
  var c=cur(),s=sessionById(c.sid),item=INDEX[c.queue[c.pos]];
  if(!idk&&!isComplete(item,ui.sel))return;
  var correct=idk?false:grade(item,ui.sel);
  var rec={id:item.id,type:item.type,idk:!!idk,correct:correct,
    ms:Math.max(0,Math.round(performance.now()-shownAt)),answer:idk?null:describe(item,ui.sel)};
  if(item.step!=null)rec.step=item.step;
  if(item.skill)rec.skill=item.skill;
  if(item.isRetry)rec.retry=true;

  if(s.mode==="lesson"){
    var skillKey=item.skill||item.id,prior=store.misses[skillKey]||0,fb={item:item,sel:idk?null:ui.sel,correct:correct,idk:!!idk,parts:[],again:false};
    if(correct){if(item.why)fb.parts.push(item.why)}
    else{
      store.misses[skillKey]=prior+1;
      var sp=specificWrong(item,idk?null:ui.sel);if(sp){fb.parts.push(sp);rec.specific=true}
      var ex=pickExplain(item,prior);if(ex.text){fb.parts.push(ex.text);rec.explain=ex.idx}
      if(item.retry&&!item.isRetry){c.queue.push(item.retry.id);fb.again=true}
    }
    c.records.push(rec);c.pos++;saveStore();
    ui.feedback=fb;
    return viewFeedback(s,fb);
  }

  c.records.push(rec);
  var next=INDEX[c.queue[c.pos+1]];
  if(next&&next.step!==item.step&&shouldStop(c.records,item.step)){c.stopped=item.step;c.queue=c.queue.slice(0,c.pos+1)}
  c.pos++;saveStore();
  run();
}
function finish(freeText){
  var c=cur(),s=sessionById(c.sid),now=new Date();
  var t=(freeText||"").trim();
  var payload={v:1,pid:BANK.kid+"-"+s.id+"-"+stamp(now),token:BANK.token||"",kid:BANK.kid,session:s.id,mode:s.mode,
    test:!!BANK.test,startedAt:c.startedAt,finishedAt:now.toISOString(),stoppedAfterStep:c.stopped,
    items:c.records,free:t?t.slice(0,400):null,misses:store.misses};
  store.done[s.id]={at:now.toISOString()};
  store.outbox.push(payload);
  /* Keep a copy on this computer as well, in case a send cannot be confirmed. */
  store.archive=(store.archive||[]).concat([payload]).slice(-15);
  var first=c.records.filter(function(r){return !r.retry}),ret=c.records.filter(function(r){return r.retry});
  ui.last={mode:s.mode,right:first.filter(function(r){return r.correct}).length,asked:first.length,fixed:ret.filter(function(r){return r.correct}).length};
  store.cur=null;saveStore();
  viewDone();
  flush();
}

/* ---------- screens ---------- */
function viewError(kind){
  var msg={
    nokey:"This page needs its full bookmark to open. Ask Dad for the link.",
    badkey:"This link did not unlock the page. Part of it may be missing. Ask Dad for the link.",
    insecure:"This page needs a secure (https) address to open.",
    offline:"The lessons could not be loaded. Check the internet connection and try again."
  }[kind]||"Something went wrong. Try opening the bookmark again.";
  show([h("h1",null,"Sentence ",h("span",{class:"hl",text:"lab"})),h("p",{class:"lede",text:msg}),
    kind==="offline"?h("div",{class:"actions end"},h("button",{class:"btn",type:"button",text:"Try again",onclick:function(){location.reload()}})):null]);
}

function viewHome(){
  var next=nextSession(),c=cur(),resume=!!(next&&c&&c.sid===next.id),nodes=[];
  nodes.push(h("h1",null,"Hi, ",h("span",{class:"hl",text:BANK.name}),"."));
  if(!next){
    nodes.push(h("p",{class:"lede",text:"You are all caught up. New lessons are on the way."}));
  }else if(BANK.daily!==false&&doneToday()&&!resume){
    nodes.push(h("p",{class:"lede",text:"You are done for today. Come back tomorrow for the next one."}));
  }else{
    nodes.push(h("div",{class:"today"},
      h("span",{class:"eyebrow",text:resume?"Keep going":"Today"}),
      h("h2",{text:next.title}),
      next.blurb?h("p",{class:"lede",text:next.blurb}):null));
    nodes.push(h("div",{class:"actions end"},
      h("button",{class:"btn",type:"button",text:resume?"Keep going":"Start",onclick:function(){
        if(next.mode==="check"&&!resume)return viewCheckIntro(next);
        begin(next,resume);
      }})));
  }
  nodes.push(statusNode());
  if(BANK.test)nodes.push(h("button",{class:"link",type:"button",text:"Start the test over",onclick:function(){
    store={done:{},outbox:store.outbox,misses:{},archive:store.archive};saveStore();viewHome();}}));
  show(nodes);
}

function viewCheckIntro(s){
  show([
    h("h1",null,"A quick ",h("span",{class:"hl",text:"check-in"})),
    h("p",{class:"lede",text:"This is not a test, and there is no score. It shows where your grammar lessons should start."}),
    h("p",{class:"lede",text:"Some questions will be about things you have not learned yet. That is expected. If you do not know one, tap \u201cI don\u2019t know yet.\u201d That helps more than a guess."}),
    h("div",{class:"actions"},
      h("button",{class:"btn ghost",type:"button",text:"Back",onclick:viewHome}),
      h("button",{class:"btn",type:"button",text:"Start",onclick:function(){begin(s,false)}}))
  ]);
}

function markedSentence(sentence,mark){
  var p=h("span",{class:"ex-s"});
  tokens(sentence).forEach(function(t,i){
    if(mark&&mark.indexOf(i)>=0)p.append(h("span",{class:"hl",text:t})," ");else p.append(t+" ");
  });
  return p;
}
function viewTeach(s){
  var c=cur(),card=s.teach[c.teachIdx];
  show([
    h("div",{class:"top"},h("span",{text:s.title})),
    h("h2",{text:card.title}),
    h("div",{class:"teach-body"},(card.body||[]).map(function(t){return h("p",{text:t})}),
      (card.examples||[]).map(function(ex){
        return h("div",{class:"example"},markedSentence(ex.sentence,ex.mark),ex.note?h("span",{class:"ex-n",text:ex.note}):null);
      })),
    h("div",{class:"actions end"},h("button",{class:"btn",type:"button",text:c.teachIdx+1<s.teach.length?"Next":"Try some",onclick:function(){
      c.teachIdx++;if(c.teachIdx>=s.teach.length)c.phase="items";saveStore();run();}}))
  ]);
}

function topBar(c,label){
  var bar=h("div",{class:"bar",role:"progressbar","aria-label":"Progress","aria-valuemin":"0","aria-valuemax":String(c.queue.length),"aria-valuenow":String(c.pos)},h("i"));
  bar.firstChild.style.width=Math.round(100*c.pos/Math.max(1,c.queue.length))+"%";
  return h("div",{class:"top"},h("span",{text:label}),bar);
}
function viewQuestion(s,item){
  var c=cur(),lesson=s.mode==="lesson";
  var nextBtn=h("button",{class:"btn",type:"button",text:lesson?"Check":"Next",onclick:function(){submit(false)}});
  function refreshNext(){nextBtn.disabled=!isComplete(item,ui.sel)}
  var body=answerBody(item,refreshNext);
  refreshNext();
  show([
    topBar(c,(item.isRetry?"One more like it":"Question "+(c.pos+1))),
    h("h2",{text:item.prompt}),
    item.quote?h("p",{class:"quote",text:item.quote}):null,
    item.type==="tap"?h("p",{class:"helper",text:"Tap a word to highlight it. Tap it again to undo."}):null,
    body,
    h("div",{class:"actions"},
      h("button",{class:"btn ghost",type:"button",text:"I don\u2019t know yet",onclick:function(){submit(true)}}),
      nextBtn)
  ]);
}

function answerBody(item,refreshNext){
  if(item.type==="tap"){
    var wrap=h("p",{class:"sentence"});
    tokens(item.sentence).forEach(function(t,i){
      var b=h("button",{type:"button",class:"word","aria-pressed":"false",text:t});
      b.addEventListener("click",function(){
        var k=ui.sel.indexOf(i);
        if(k>=0)ui.sel.splice(k,1);else ui.sel.push(i);
        b.setAttribute("aria-pressed",k>=0?"false":"true");refreshNext();
      });
      wrap.append(b," ");
    });
    return wrap;
  }
  if(item.type==="choice"){
    var btns=item.options.map(function(o,i){
      var b=h("button",{type:"button",class:"opt",role:"radio","aria-checked":"false",text:o});
      b.addEventListener("click",function(){
        ui.sel=i;btns.forEach(function(x,j){x.setAttribute("aria-checked",j===i?"true":"false")});refreshNext();
      });
      return b;
    });
    return h("div",{class:"opts",role:"radiogroup","aria-label":"Answers"},btns);
  }
  if(item.type==="sort"){
    return h("div",{class:"sort"},item.words.map(function(w,i){
      var segs=item.bins.map(function(bn,j){
        var b=h("button",{type:"button",class:"seg",role:"radio","aria-checked":"false",text:bn});
        b.addEventListener("click",function(){
          ui.sel[i]=j;segs.forEach(function(x,k){x.setAttribute("aria-checked",k===j?"true":"false")});refreshNext();
        });
        return b;
      });
      return h("div",{class:"sort-row",role:"radiogroup","aria-label":w},h("span",{class:"sort-word",text:w}),h("span",{class:"segs"},segs));
    }));
  }
  var line=h("div",{class:"build-line","aria-label":"Your sentence"}),tray=h("div",{class:"build-tray","aria-label":"Words to use"});
  function draw(){
    line.replaceChildren();tray.replaceChildren();
    if(!ui.sel.length)line.append(h("span",{class:"build-hint",text:"Tap the words below in order."}));
    ui.sel.forEach(function(ti,pos){
      line.append(h("button",{type:"button",class:"tile placed",text:item.tiles[ti],"aria-label":item.tiles[ti]+", tap to take back",
        onclick:function(){ui.sel.splice(pos,1);draw();refreshNext()}}));
    });
    if(ui.sel.length===item.tiles.length)line.append(h("span",{class:"build-dot",text:"."}));
    item.tiles.forEach(function(t,ti){
      if(ui.sel.indexOf(ti)>=0)return;
      tray.append(h("button",{type:"button",class:"tile",text:t,onclick:function(){ui.sel.push(ti);draw();refreshNext()}}));
    });
  }
  draw();
  return h("div",{class:"build"},line,tray);
}

/* The same question, frozen, with the right answer marked. */
function reviewBody(item,sel){
  if(item.type==="tap"){
    var set=item.accept[0];
    if(sel)item.accept.forEach(function(a){if(sameSet(a,sel))set=a});
    var p=h("p",{class:"sentence review"});
    tokens(item.sentence).forEach(function(t,i){
      var cls="word"+(set.indexOf(i)>=0?" is-right":(sel&&sel.indexOf(i)>=0?" is-wrong":""));
      p.append(h("span",{class:cls,text:t})," ");
    });
    return p;
  }
  if(item.type==="choice"){
    return h("div",{class:"opts review"},item.options.map(function(o,i){
      return h("div",{class:"opt"+(i===item.answer?" is-right":(sel===i?" is-wrong":"")),text:o});
    }));
  }
  if(item.type==="sort"){
    return h("div",{class:"sort review"},item.words.map(function(w,i){
      return h("div",{class:"sort-row"},h("span",{class:"sort-word",text:w}),h("span",{class:"segs"},item.bins.map(function(bn,j){
        return h("span",{class:"seg"+(j===item.answer[i]?" is-right":(sel&&sel[i]===j?" is-wrong":"")),text:bn});
      })));
    }));
  }
  var given=sel&&sel.length?sel.map(function(i){return item.tiles[i]}).join(" ")+".":null;
  return h("div",{class:"review"},
    given&&item.accept.indexOf(given.slice(0,-1))<0?h("p",{class:"answer-line"},"You built: ",h("span",{class:"is-wrong",text:given})):null,
    h("p",{class:"answer-line"},"A right order: ",h("span",{class:"is-right",text:item.accept[0]+"."})));
}
function viewFeedback(s,fb){
  var c=cur(),last=c.pos>=c.queue.length;
  var nextBtn=h("button",{class:"btn",type:"button",text:last?"Finish":"Next",onclick:run});
  show([
    topBar(c,fb.item.isRetry?"One more like it":"Question "+c.pos),
    h("h2",{text:fb.item.prompt}),
    fb.item.quote?h("p",{class:"quote",text:fb.item.quote}):null,
    reviewBody(fb.item,fb.sel),
    h("div",{class:"fb "+(fb.correct?"good":"bad"),role:"status"},
      h("h3",{text:fb.correct?"Yes.":fb.idk?"Here is how it works.":"Not quite."}),
      fb.parts.map(function(t){return h("p",{text:t})}),
      fb.again?h("p",{class:"again",text:"You will get one more like this before the end."}):null),
    h("div",{class:"actions end"},nextBtn)
  ]);
  try{nextBtn.focus({preventScroll:true})}catch(e){}
}

function viewSummary(s){
  var c=cur(),first=c.records.filter(function(r){return !r.retry}),ret=c.records.filter(function(r){return r.retry});
  var right=first.filter(function(r){return r.correct}).length,fixed=ret.filter(function(r){return r.correct}).length;
  show([
    h("div",{class:"top"},h("span",{text:s.title})),
    h("h2",{text:"That is the whole lesson."}),
    h("p",{class:"score",text:right+" of "+first.length+" right on the first try"}),
    ret.length?h("p",{class:"lede",text:"On the second try you got "+fixed+" of "+ret.length+"."}):null,
    h("div",{class:"actions end"},h("button",{class:"btn",type:"button",text:"Next",onclick:function(){
      c.phase=s.free?"free":"end";saveStore();run();}}))
  ]);
}

function viewFree(s){
  var f=s.free||{};
  var ta=h("textarea",{id:"free-sentence",maxlength:"400","aria-label":"Your sentence",placeholder:"Type your sentence here."});
  ta.value=ui.free||"";
  ta.addEventListener("input",function(){ui.free=ta.value});
  show([
    h("div",{class:"top"},h("span",{text:"Last one"})),
    h("h2",{text:f.prompt||"Write one sentence about something you like to do."}),
    h("p",{class:"helper",text:f.helper||"Any sentence is fine. Nobody is grading it."}),
    ta,
    h("div",{class:"actions"},
      h("button",{class:"btn ghost",type:"button",text:"Skip",onclick:function(){finish(null)}}),
      h("button",{class:"btn",type:"button",text:"Done",onclick:function(){finish(ui.free)}}))
  ]);
}

function viewDone(){
  ui.send=store.outbox.length?"sending":"sent";
  show([
    h("h1",null,"All done, ",h("span",{class:"hl",text:BANK.name}),"."),
    h("p",{class:"lede",text:ui.last&&ui.last.mode==="lesson"
      ?"You got "+ui.last.right+" of "+ui.last.asked+" right on the first try. Nice work."
      :"Thanks. Your answers will shape your first lessons."}),
    statusNode(),
    h("div",{class:"actions end"},h("button",{class:"btn",type:"button",text:"Back to start",onclick:viewHome}))
  ]);
}

/* ---------- start ---------- */
(async function(){
  try{BANK=await loadBank()}catch(e){return viewError(e&&e.kind)}
  SKEY="sentence-lab."+BANK.kid;
  buildIndex();loadStore();
  viewHome();
  if(store.outbox.length)flush();
})();

window.__lab={grade:grade,shouldStop:shouldStop,pickExplain:pickExplain,specificWrong:specificWrong,tokens:tokens,bank:function(){return BANK},store:function(){return store}};
})();
