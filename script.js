



(()=>{'use strict';

const $=id=>document.getElementById(id);
const RANKS=['Bronze Beater','Silver Swooner','Golden Gooner','Emerald Edger','Diamond Didi','Platinum Predictable','Grandmaster'];
const SUPABASE_URL='https://pvezvjojpezaaebjtjzs.supabase.co';
const SUPABASE_KEY='sb_publishable_lgmTTyY4Xiksshjv3Xo8Ng_zj5HqWwi';
const TRACK_W=96,TRACK_H=72,TRACK_RADIUS=4,SEARCH_RADIUS=14;
const HAND_MOVE_PIXELS=9; // about 60 pixels in the 640-pixel camera image

let me=null,db=null,lobby=null,room=null,roomCode=null,isHost=false;
let stream=null,peer=null,uid=crypto.randomUUID(),opponent=null;
let mode='casual',duration=14500,format=2,paired=false,active=false;
let roundId=null,score=0,otherScore=0,clockTimer=null,raf=0,createAccount=false;
let handCycleStartY=null,handPeakY=null,handPhase='down';
let motionCanvas=null,motionContext=null,previousGray=null,latestGray=null;
let trackX=null,trackY=null,trackConfidence=0,soloEndAt=0;
let remoteAudioContext=null,remoteAnalyser=null,remoteMeterFrame=0;
let remoteMeterData=null,remoteAudioStream=null,remoteAudioMuted=true;

const accounts=()=>{
  try{return JSON.parse(localStorage.getItem('grankProfiles')||'{}')}
  catch{return{}}
};
const saveAccounts=x=>localStorage.setItem('grankProfiles',JSON.stringify(x));

function xpNeed(l){return l<=3?4000:8500}
function progress(xp){
  let lv=1,rest=Math.max(0,xp||0);
  while(lv<99&&rest>=xpNeed(lv)){rest-=xpNeed(lv);lv++}
  return{lv,rest,need:lv<99?xpNeed(lv):0};
}
function lvl(a){return progress(a.xp).lv}
function levelText(a){return lvl(a)>=99?'99 [MAX]':String(lvl(a))}
function rankText(a){
  return a.rank>=6?'Grandmaster':`${RANKS[a.rank||0]} ${a.step||1}`;
}
function escapeHtml(s){
  return String(s).replace(/[&<>"']/g,c=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function refresh(){
  if(!me)return;
  const p=progress(me.xp);
  $('profileButton').textContent=`${me.username} · Lv ${levelText(me)}`;
  $('level').textContent=levelText(me);
  $('rank').textContent=rankText(me);
  $('xptext').textContent=p.lv===99
    ?'Maximum level reached'
    :`${p.rest.toLocaleString()} / ${p.need.toLocaleString()} XP`;
  $('xpbar').style.width=`${p.lv===99?100:p.rest/p.need*100}%`;
  $('rankprogress').textContent=me.rank>=6
    ?'MAX RANK'
    :`Step ${me.step||1} / 5`;
  renderBoard();
}

async function ensureDb(){
  if(!window.supabase)throw Error('Supabase library did not load.');
  if(!db)db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
}
function profileRow(a){
  return{
    username_key:a.username.toLowerCase(),
    username:a.username,
    xp:Number(a.xp)||0,
    rank:Number(a.rank)||0,
    step:Number(a.step)||1,
    losses:Number(a.losses)||0,
    updated_at:new Date().toISOString()
  };
}
async function syncProfile(a){
  await ensureDb();
  const{error}=await db.from('grank_profiles')
    .upsert(profileRow(a),{onConflict:'username_key'});
  if(error)throw error;
}
async function renderBoard(){
  const target=$('leaderboard');
  if(!target)return;
  target.textContent='Loading online leaderboard…';
  try{
    await ensureDb();
    const{data,error}=await db.from('grank_profiles')
      .select('username,xp,rank,step,losses')
      .order('xp',{ascending:false})
      .limit(10);
    if(error)throw error;
    target.innerHTML=(data||[]).map((a,i)=>
      `<div class="row"><b>${i+1}. ${escapeHtml(a.username)}</b><span>Lv ${levelText(a)} · ${escapeHtml(rankText(a))}</span></div>`
    ).join('')||'No online profiles yet.';
  }catch(e){
    target.textContent='Online leaderboard unavailable. Check the Supabase table and public read policy.';
    console.error('Leaderboard load failed:',e);
  }
}
function writeMe(){
  const all=accounts();
  all[me.username.toLowerCase()]=me;
  saveAccounts(all);
  refresh();
  syncProfile(me).then(renderBoard).catch(e=>{
    console.error('Profile sync failed:',e);
    $('leaderboard').textContent='Could not save your score online. Check the Supabase table and write policies.';
  });
}
function login(){
  // Don’t block Solo mode with the login modal.
  try{
    const s=JSON.parse(localStorage.getItem('grankRemember')||'null');
    if(s){
      const a=accounts()[s.name];
      if(a&&a.pinHash===s.hash){me=a;refresh()}
    }
  }catch(e){
    console.warn('Could not restore saved profile:',e);
  }
}
async function hashPin(pin){
  const bytes=await crypto.subtle.digest(
    'SHA-256',new TextEncoder().encode(pin)
  );
  return Array.from(new Uint8Array(bytes),b=>
    b.toString(16).padStart(2,'0')
  ).join('');
}

$('loginTab').onclick=()=>{
  createAccount=false;
  $('loginTab').classList.add('selected');
  $('createTab').classList.remove('selected');
  $('confirmWrap').classList.add('hidden');
};
$('createTab').onclick=()=>{
  createAccount=true;
  $('createTab').classList.add('selected');
  $('loginTab').classList.remove('selected');
  $('confirmWrap').classList.remove('hidden');
};
$('authForm').onsubmit=async e=>{
  e.preventDefault();
  const name=$('username').value.trim();
  const pin=$('pin').value;
  const key=name.toLowerCase();
  const all=accounts();
  $('authError').textContent='';

  if(!name||!/^[0-9]{4}$/.test(pin)){
    $('authError').textContent='Enter a username and exactly four digits.';
    return;
  }

  const pinHash=await hashPin(pin);
  if(createAccount){
    if(pin!==$('pinConfirm').value){
      $('authError').textContent='PIN entries do not match.';
      return;
    }
    if(all[key]){
      $('authError').textContent='That username is already used on this browser.';
      return;
    }
    me={username:name,pinHash,xp:0,rank:0,step:1,losses:0};
    all[key]=me;
    saveAccounts(all);
  }else{
    if(!all[key]||all[key].pinHash!==pinHash){
      $('authError').textContent='Username or PIN is incorrect.';
      return;
    }
    me=all[key];
  }

  localStorage.setItem('grankRemember',JSON.stringify({name:key,hash:pinHash}));
  $('auth').classList.add('hidden');
  refresh();
  syncProfile(me).then(renderBoard).catch(err=>{
    console.error('Initial profile sync failed:',err);
    $('leaderboard').textContent='Profile is saved locally, but could not be published online. Check Supabase setup.';
  });
};

$('profileButton').onclick=()=>$('auth').classList.remove('hidden');
$('howOpen').onclick=()=>$('how').classList.remove('hidden');
$('howClose').onclick=()=>$('how').classList.add('hidden');

$('lookupButton').onclick=async()=>{
  const key=$('lookup').value.trim().toLowerCase();
  const out=$('lookupResult');
  if(!key){
    out.innerHTML='<p class="muted">Enter a username to search.</p>';
    return;
  }
  out.innerHTML='<p class="muted">Searching online profiles…</p>';
  try{
    await ensureDb();
    const{data,error}=await db.from('grank_profiles')
      .select('username,xp,rank,step')
      .eq('username_key',key)
      .maybeSingle();
    if(error)throw error;
    out.innerHTML=data
      ?`<div class="row"><b>${escapeHtml(data.username)}</b><span>Lv ${levelText(data)} · ${escapeHtml(rankText(data))}</span></div>`
      :'<p class="muted">No online player found.</p>';
  }catch(e){
    console.error('Player lookup failed:',e);
    out.innerHTML='<p class="muted">Online search unavailable. Check the Supabase table and read policy.</p>';
  }
};
$('lookup').onkeydown=e=>{
  if(e.key==='Enter')$('lookupButton').click();
};

/* Add Solo mode without requiring a separate HTML edit. */
function addSoloMode(){
  const modes=document.querySelector('.modes');
  if(!modes||$('soloStart'))return;

  const style=document.createElement('style');
  style.textContent=`
    .modes{grid-template-columns:repeat(4,minmax(0,1fr))}
    .solo-mode .action{background:#000;color:#fff;border:1px solid #555}
    @media(max-width:720px){.modes{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);

  const card=document.createElement('article');
  card.className='card mode solo-mode';
  card.innerHTML=`
    <span class="online">10 seconds</span>
    <h2>Solo Challenge</h2>
    <p>Get the most reps you can in 10 seconds. No login required.</p>
    <button class="action" id="soloStart" type="button">Start Solo</button>
  `;
  modes.appendChild(card);
  $('soloStart').onclick=startSolo;
}

async function camera(){
  if(stream){
    if(!raf)detect();
    return;
  }
  if(!navigator.mediaDevices?.getUserMedia){
    throw Error('Camera needs HTTPS or localhost.');
  }

  try{
stream=await navigator.mediaDevices.getUserMedia({
  video:{width:640,height:480,facingMode:'user'},
  audio:{
    echoCancellation:true,
    noiseSuppression:true,
    autoGainControl:true
  }
});

    const video=$('myVideo');
    video.srcObject=stream;
    await video.play();

    motionCanvas=document.createElement('canvas');
    motionCanvas.width=TRACK_W;
    motionCanvas.height=TRACK_H;
    motionContext=motionCanvas.getContext('2d',{willReadFrequently:true});
    previousGray=null;
    latestGray=null;
    trackX=null;
    trackY=null;

    setHandStatus('Click the center of your palm to track it');
    detect();
  }catch(e){
    if(stream){
      stream.getTracks().forEach(t=>t.stop());
      stream=null;
    }
    throw e;
  }
}

function detect(){
  if(!stream)return;

  const video=$('myVideo');
  if(video.readyState>=2&&motionContext){
    try{
      motionContext.drawImage(video,0,0,TRACK_W,TRACK_H);
      const rgba=motionContext.getImageData(0,0,TRACK_W,TRACK_H).data;
      const gray=new Uint8Array(TRACK_W*TRACK_H);

      for(let i=0,p=0;i<rgba.length;i+=4,p++){
        gray[p]=(rgba[i]*.299+rgba[i+1]*.587+rgba[i+2]*.114)|0;
      }

      latestGray=gray;
      if(trackX!==null&&previousGray)trackMotion(gray);
      previousGray=gray;
    }catch(e){
      console.warn('Camera frame tracking skipped:',e);
    }
  }

  raf=requestAnimationFrame(detect);
}

function trackMotion(current){
  let bestX=trackX,bestY=trackY,bestError=Infinity;
  const r=TRACK_RADIUS;
  const min=r+1,maxX=TRACK_W-r-2,maxY=TRACK_H-r-2;

  for(let dy=-SEARCH_RADIUS;dy<=SEARCH_RADIUS;dy++){
    for(let dx=-SEARCH_RADIUS;dx<=SEARCH_RADIUS;dx++){
      const candidateX=trackX+dx;
      const candidateY=trackY+dy;
      if(candidateX<min||candidateX>maxX||candidateY<min||candidateY>maxY)continue;

      let oldMean=0,newMean=0,count=0;
      for(let py=-r;py<=r;py++){
        for(let px=-r;px<=r;px++){
          oldMean+=previousGray[(trackY+py)*TRACK_W+trackX+px];
          newMean+=current[(candidateY+py)*TRACK_W+candidateX+px];
          count++;
        }
      }
      oldMean/=count;
      newMean/=count;

      let error=0;
      for(let py=-r;py<=r;py++){
        for(let px=-r;px<=r;px++){
          const oldPixel=previousGray[(trackY+py)*TRACK_W+trackX+px]-oldMean;
          const newPixel=current[(candidateY+py)*TRACK_W+candidateX+px]-newMean;
          error+=Math.abs(oldPixel-newPixel);
        }
      }

      error/=count;
      if(error<bestError){
        bestError=error;
        bestX=candidateX;
        bestY=candidateY;
      }
    }
  }

  trackConfidence=bestError;
  if(bestError<48){
    trackX=bestX;
    trackY=bestY;
    drawTrackedPoint();
    scoreMovement(trackY);
  }else{
    setHandStatus('Tracking lost — click your palm to recalibrate');
  }
}

function drawTrackedPoint(){
  const canvas=$('canvas');
  const ctx=canvas.getContext('2d');
  const scaleX=canvas.width/TRACK_W;
  const scaleY=canvas.height/TRACK_H;
  const x=trackX*scaleX;
  const y=trackY*scaleY;
  const targetY=handPhase==='down'
    ?handCycleStartY-HAND_MOVE_PIXELS
    :(handPeakY??trackY)+HAND_MOVE_PIXELS;

  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.setLineDash([7,7]);
  ctx.lineWidth=2;
  ctx.strokeStyle=handPhase==='down'?'#47d99a':'#ff6677';
  ctx.beginPath();
  ctx.moveTo(0,targetY*scaleY);
  ctx.lineTo(canvas.width,targetY*scaleY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(x,y,12,0,Math.PI*2);
  ctx.fillStyle=trackConfidence<30?'#47d99a':'#ffd56a';
  ctx.fill();
  ctx.lineWidth=3;
  ctx.strokeStyle='#fff';
  ctx.stroke();
  ctx.restore();
}

function scoreMovement(y){
  if(!active)return;
  if(handCycleStartY===null)handCycleStartY=y;

  if(handPhase==='down'){
    if(handCycleStartY-y<HAND_MOVE_PIXELS){
      handCycleStartY+=(y-handCycleStartY)*.03;
    }

    if(handCycleStartY-y>=HAND_MOVE_PIXELS){
      handPhase='up';
      handPeakY=y;
      setHandStatus('Good — now move your hand down');
    }else{
      setHandStatus('Move your hand up');
    }
    return;
  }

  handPeakY=Math.min(handPeakY??y,y);
  if(y-handPeakY>=HAND_MOVE_PIXELS){
    score++;
    setScore();
    handPhase='down';
    handCycleStartY=y;
    handPeakY=null;
    setHandStatus('Rep scored! Move your hand up again');
  }else{
    setHandStatus('Good — now move your hand down');
  }
}

function setHandStatus(text){
  const status=$('handStatus');
  if(status)status.textContent=text;
}

/* Click the palm in the mirrored preview to seed the frame tracker. */
$('canvas').addEventListener('click',event=>{
  if(!latestGray)return;

  const rect=event.currentTarget.getBoundingClientRect();
  const displayX=(event.clientX-rect.left)/rect.width;
  const displayY=(event.clientY-rect.top)/rect.height;

  trackX=Math.max(TRACK_RADIUS+1,Math.min(
    TRACK_W-TRACK_RADIUS-2,
    Math.round((1-displayX)*TRACK_W)
  ));
  trackY=Math.max(TRACK_RADIUS+1,Math.min(
    TRACK_H-TRACK_RADIUS-2,
    Math.round(displayY*TRACK_H)
  ));

  previousGray=latestGray.slice();
  handCycleStartY=trackY;
  handPeakY=null;
  handPhase='down';
  trackConfidence=0;
  drawTrackedPoint();

  if(mode==='solo'&&!active){
    startSoloTimer();
  }else{
    setHandStatus(active
      ?'Palm calibrated — move up and down'
      :'Palm calibrated — start or join a match');
  }
});

async function startSolo(){
  mode='solo';
  duration=10000;
  lobby=null;
  opponent=null;

  try{
    await camera();
    $('menu').classList.add('hidden');
    $('arena').classList.remove('hidden');
    $('leftName').textContent='Solo challenge';
    $('rightName').textContent='You';
    $('leftScore').textContent='—';
    $('rightScore').textContent='0';
    $('myBadge').textContent='0';
    $('opBadge').textContent='—';
    $('myTag').textContent='Solo';
    $('opTag').textContent='Solo';
    $('idle').style.display='none';
    $('clock').textContent='Calibrate';
    setHandStatus('Click the center of your palm to calibrate and start');
  }catch(e){
    alert(e.message||'Could not start the camera.');
    cleanupToMenu();
  }
}

function startSoloTimer(){
  if(active)return;

  active=true;
  score=0;
  otherScore=0;
  handPhase='down';
  handPeakY=null;
  handCycleStartY=trackY;
  setScore();

  soloEndAt=Date.now()+10000;
  clearInterval(clockTimer);
  clockTimer=setInterval(()=>{
    const remaining=Math.max(0,soloEndAt-Date.now());
    $('clock').textContent=`${(remaining/1000).toFixed(1)}s`;

    if(remaining<=0){
      clearInterval(clockTimer);
      finishRound(false);
    }
  },50);

  setHandStatus('Go! Move your hand up and down');
}

function setScore(){
  $('rightScore').textContent=score;
  $('myBadge').textContent=score;
  if(lobby){
    lobby.send({
      type:'broadcast',
      event:'game',
      payload:{type:'score',from:uid,score}
    }).catch(()=>{});
  }
}
function setOtherScore(n){
  otherScore=n;
  $('leftScore').textContent=n;
  $('opBadge').textContent=n;
}
function displayArena(){
  $('menu').classList.add('hidden');
  $('arena').classList.remove('hidden');
  $('myTag').textContent=me
    ?`${me.username} · Lv ${levelText(me)}`
    :'Solo';
  $('leftName').textContent=opponent?.username||'Opponent';
  $('opTag').textContent=opponent?.username||'Opponent';
  $('idle').style.display='grid';
}
async function send(payload){
  if(lobby){
    await lobby.send({
      type:'broadcast',
      event:'game',
      payload:{...payload,from:uid}
    });
  }
}



function stopRemoteAudioMeter(){
  if(remoteMeterFrame)cancelAnimationFrame(remoteMeterFrame);
  remoteMeterFrame=0;

  if(remoteAudioContext){
    remoteAudioContext.close().catch(()=>{});
  }

  remoteAudioContext=null;
  remoteAnalyser=null;
  remoteMeterData=null;
  remoteAudioStream=null;

  const level=$('remoteLevel');
  if(level)level.style.width='0%';
}

function startRemoteAudioMeter(mediaStream){
  if(remoteAudioStream===mediaStream)return;

  stopRemoteAudioMeter();
  remoteAudioStream=mediaStream;

  const hasMic=mediaStream.getAudioTracks().some(track=>track.enabled);
  if(!hasMic)return;

  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass)return;

  try{
    remoteAudioContext=new AudioContextClass();
    remoteAnalyser=remoteAudioContext.createAnalyser();
    remoteAnalyser.fftSize=512;
    remoteMeterData=new Uint8Array(remoteAnalyser.fftSize);

    const source=remoteAudioContext.createMediaStreamSource(mediaStream);
    const silentGain=remoteAudioContext.createGain();
    silentGain.gain.value=0;

    source.connect(remoteAnalyser);
    remoteAnalyser.connect(silentGain);
    silentGain.connect(remoteAudioContext.destination);

    const updateMeter=()=>{
      if(!remoteAnalyser||!remoteMeterData)return;

      remoteAnalyser.getByteTimeDomainData(remoteMeterData);
      let sum=0;
      for(const sample of remoteMeterData){
        const value=(sample-128)/128;
        sum+=value*value;
      }

      const rms=Math.sqrt(sum/remoteMeterData.length);
      const percent=Math.min(100,Math.max(0,Math.round(rms*350)));
      $('remoteLevel').style.width=`${percent}%`;
      remoteMeterFrame=requestAnimationFrame(updateMeter);
    };

    updateMeter();
  }catch(err){
    console.warn('Could not start opponent microphone meter:',err);
  }
}

$('remoteMute').onclick=async()=>{
  remoteAudioMuted=!remoteAudioMuted;
  $('opVideo').muted=remoteAudioMuted;
  $('remoteMute').textContent=remoteAudioMuted
    ?'Unmute opponent'
    :'Mute opponent';

  if(!remoteAudioMuted&&remoteAudioContext?.state==='suspended'){
    try{
      await remoteAudioContext.resume();
    }catch(err){
      console.warn('Could not enable opponent audio:',err);
    }
  }

  if(!remoteAudioMuted){
    $('opVideo').play().catch(()=>{});
  }
};
      
async function setupPeer(){
  if(peer||(mode==='private'&&format===4))return;
  peer=new RTCPeerConnection({
    iceServers:[
      {urls:'stun:stun.l.google.com:19302'},
      {urls:'stun:stun1.l.google.com:19302'}
    ]
  });
  stream?.getTracks().forEach(t=>peer.addTrack(t,stream));
  peer.ontrack=e=>{
    const remoteStream=e.streams[0];
    $('opVideo').srcObject=remoteStream;
    $('opVideo').muted=remoteAudioMuted;
    startRemoteAudioMeter(remoteStream);
    $('idle').style.display='none';
    $('opVideo').play().catch(()=>{});
  };
  peer.onicecandidate=e=>{
    if(e.candidate)send({type:'ice',candidate:e.candidate});
  };
  peer.onnegotiationneeded=async()=>{
    try{
      await peer.setLocalDescription();
      send({type:'description',description:peer.localDescription});
    }catch(err){
      console.error(err);
    }
  };
}
async function signal(p){
  if(!p||p.from===uid)return;
  if(p.type==='score'){setOtherScore(Number(p.score)||0);return}
  if(p.type==='start'){startRound(p.token,p.endAt);return}
  if(p.type==='end'){
    if(p.token===roundId)finishRound(true);
    return;
  }

  await setupPeer();
  if(!peer)return;
  if(p.type==='description'){
    const collision=p.description.type==='offer'&&peer.signalingState!=='stable';
    if(collision&&uid>p.from)return;
    await peer.setRemoteDescription(p.description);
    if(p.description.type==='offer'){
      await peer.setLocalDescription();
      send({type:'description',description:peer.localDescription});
    }
  }else if(p.type==='ice'&&p.candidate){
    try{await peer.addIceCandidate(p.candidate)}
    catch(err){console.warn('ICE candidate ignored',err)}
  }
}
function startRound(token,endAt){
  if(active||!Number.isFinite(endAt))return;
  roundId=token;
  active=true;
  score=0;
  otherScore=0;
  handCycleStartY=trackY;
  handPeakY=null;
  handPhase='down';
  setScore();
  setOtherScore(0);
  displayArena();
  clearInterval(clockTimer);

  clockTimer=setInterval(()=>{
    const n=Math.max(0,Math.ceil((endAt-Date.now())/1000));
    $('clock').textContent=`${n}s`;
    if(Date.now()>=endAt)finishRound(false);
  },100);
}
function finishRound(remote){
  if(!active)return;
  active=false;
  clearInterval(clockTimer);
  if(!remote)send({type:'end',token:roundId});

  if(mode==='private'){
    cleanupToMenu();
    return;
  }
  if(mode==='solo'){
    let best=Number(localStorage.getItem('grankSoloBest')||0);
    const record=score>best;
    if(record){
      best=score;
      localStorage.setItem('grankSoloBest',String(best));
    }
    $('trophy').textContent='⏱️';
    $('resultTitle').textContent='Solo Challenge Complete';
    $('resultScore').textContent=`Your score: ${score}`;
    $('earned').textContent=`Personal best: ${best}`;
    $('rankEarned').textContent=record?'New personal best!':'';
    $('result').classList.remove('hidden');
    return;
  }

  
  const won=score>otherScore;
  const tie=score===otherScore;
  const xp=mode==='casual'
    ?300+(won?1500:0)
    :mode==='ranked'
      ?(won?2500:tie?100:-200)
      :100;
  let note='';
  

  if(mode==='ranked'){
    if(won){
      me.losses=0;
      if(me.rank<6){
        if(me.step>=5){
          me.rank++;
          me.step=1;
          note=`Promoted to ${rankText(me)}`;
        }else{
          me.step++;
        }
      }
    }else if(!tie&&me.rank<6){
      me.losses=(me.losses||0)+1;
      if(me.losses>=4){
        me.losses=0;
        if(me.rank>0){
          me.rank--;
          me.step=1;
          note=`Dropped to ${rankText(me)}`;
        }else{
          me.step=1;
        }
      }
    }
  }

  me.xp=Math.max(0,(Number(me.xp)||0)+xp);
  
  writeMe();
  $('trophy').textContent=won?'🏆':tie?'🤝':'🥊';
  $('resultTitle').textContent=won?'Victory':tie?'Draw':'Defeat';
  $('resultScore').textContent=`${score} – ${otherScore}`;
  $('earned').textContent=`+${xp.toLocaleString()} XP`;
  $('rankEarned').textContent=note;
  $('result').classList.remove('hidden');
}

function cleanupToMenu(){
  active=false;
  clearInterval(clockTimer);
  if(raf)cancelAnimationFrame(raf);
  raf=0;

  if(peer){peer.close();peer=null}
  stopRemoteAudioMeter();
  if(lobby&&db)db.removeChannel(lobby);
  lobby=null;
  paired=false;
  opponent=null;

  if(stream){
    stream.getTracks().forEach(t=>t.stop());
    stream=null;
  }
  $('myVideo').srcObject=null;
  previousGray=null;
  latestGray=null;
  motionCanvas=null;
  motionContext=null;
  trackX=null;
  trackY=null;
  remoteAudioMuted=true;
  $('opVideo').muted=true;
  $('remoteMute').textContent='Unmute opponent';


  
  $('arena').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('roomWaiting').classList.add('hidden');
  $('matching').classList.add('hidden');
}
$('returnMenu').onclick=()=>{
  $('result').classList.add('hidden');
  cleanupToMenu();
};
$('cancel').onclick=cleanupToMenu;
$('roomLeave').onclick=cleanupToMenu;

function setOnline(modeName,n){
  const id=modeName==='casual'
    ?'casualOnline'
    :modeName==='ranked'
      ?'rankedOnline'
      :'privateOnline';
  $(id).textContent=`${n} online`;
}
async function publicQueue(which){
  if(!me){$('auth').classList.remove('hidden');return}
  mode=which;
  duration=14500;

  try{
    $('matching').classList.remove('hidden');
    $('matchingTitle').textContent=`Finding ${which} match`;
    await ensureDb();
    await camera();

    const ch=db.channel(`grank-${which}-queue-v4`,{
      config:{broadcast:{self:false},presence:{key:uid}}
    });
    lobby=ch;
    let claimed=false;

    ch.on('presence',{event:'sync'},()=>{
      const ps=ch.presenceState();
      const people=Object.entries(ps)
        .map(([id,vals])=>({id,...(vals[0]||{})}))
        .filter(p=>p.id!==uid);

      setOnline(which,Object.keys(ps).length);
      if(!claimed&&people.length){
        const candidate=people.sort((a,b)=>a.id.localeCompare(b.id))[0];
        if(uid.localeCompare(candidate.id)<0){
          claimed=true;
          opponent=candidate;
          opponent.id=candidate.id;
          ch.send({
            type:'broadcast',
            event:'match',
            payload:{
              type:'invite',
              to:candidate.id,
              from:uid,
              username:me.username
            }
          });
        }
      }
    });

    ch.on('broadcast',{event:'match'},async({payload:p})=>{
      if(!p)return;
      if(p.type==='invite'&&p.to===uid&&!claimed){
        claimed=true;
        opponent={id:p.from,username:p.username};
        ch.send({
          type:'broadcast',
          event:'match',
          payload:{
            type:'accept',
            to:p.from,
            from:uid,
            username:me.username
          }
        });
        await matched();
      }else if(p.type==='accept'&&p.to===uid&&!paired){
        opponent={id:p.from,username:p.username};
        await matched();
      }
    });

    ch.on('broadcast',{event:'game'},({payload})=>{
      if(payload?.from===opponent?.id)signal(payload);
    });

    const status=await ch.subscribe(async s=>{
      if(s==='SUBSCRIBED'){
        await ch.track({
          username:me.username,
          mode:which,
          joined:Date.now()
        });
        $('matchingText').textContent='Searching for an opponent…';
      }
    });

    if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'){
      throw Error('Could not connect to online matchmaking.');
    }

    setTimeout(()=>{
      if(!paired&&lobby===ch){
        $('matchingText').textContent='Still searching — you can cancel or keep waiting.';
      }
    },7000);
  }catch(e){
    $('matching').classList.add('hidden');
    alert(e.message||'Could not start matchmaking.');
    cleanupToMenu();
  }
}
async function matched(){
  if(paired)return;
  paired=true;
  $('matching').classList.add('hidden');
  displayArena();
  await setupPeer();

  if(uid.localeCompare(opponent.id)<0){
    const token=crypto.randomUUID();
    const endAt=Date.now()+duration;
    send({type:'start',token,endAt});
    startRound(token,endAt);
  }else{
    $('clock').textContent='Get ready…';
  }
}
document.querySelectorAll('[data-queue]').forEach(b=>{
  b.onclick=()=>publicQueue(b.dataset.queue);
});

$('privateOpen').onclick=()=>{
  if(!me){$('auth').classList.remove('hidden');return}
  $('private').classList.remove('hidden');
};
$('privateClose').onclick=()=>$('private').classList.add('hidden');
$('joinTab').onclick=()=>{
  $('joinTab').classList.add('selected');
  $('hostTab').classList.remove('selected');
  $('joinPane').classList.remove('hidden');
  $('hostPane').classList.add('hidden');
};
$('hostTab').onclick=()=>{
  $('hostTab').classList.add('selected');
  $('joinTab').classList.remove('selected');
  $('hostPane').classList.remove('hidden');
  $('joinPane').classList.add('hidden');
};

async function privateJoin(code,asHost,players,seconds){
  if(!/^\d{3}$/.test(code)){
    $('privateError').textContent='Room code must have 3 digits.';
    return;
  }

  try{
    mode='private';
    roomCode=code;
    isHost=asHost;
    format=Number(players);
    duration=Number(seconds)*1000;
    $('private').classList.add('hidden');
    $('roomWaiting').classList.remove('hidden');
    $('codeDisplay').textContent=code;

    await ensureDb();
    await camera();

    lobby=db.channel(`grank-private-${code}`,{
      config:{broadcast:{self:false},presence:{key:uid}}
    });
    lobby.on('presence',{event:'sync'},()=>{
      const state=lobby.presenceState();
      const playersNow=Object.entries(state)
        .map(([id,v])=>({id,...v[0]}));

      $('roomState').textContent=`${playersNow.length} / ${format} players in room`;
      setOnline('private',Object.keys(state).length);

      if(isHost&&playersNow.length===format&&!active){
        const token=crypto.randomUUID();
        const endAt=Date.now()+duration;
        lobby.send({
          type:'broadcast',
          event:'room',
          payload:{type:'start',token,endAt,players:format}
        });
        setTimeout(()=>startRound(token,endAt),150);
      }
    });

    lobby.on('broadcast',{event:'room'},({payload:p})=>{
      if(p?.type==='start'&&p.players===format)startRound(p.token,p.endAt);
      if(p?.type==='end')cleanupToMenu();
    });
    lobby.on('broadcast',{event:'game'},({payload:p})=>signal(p));
    await lobby.subscribe(async state=>{
      if(state==='SUBSCRIBED'){
        await lobby.track({
          username:me.username,
          host:isHost,
          format,
          joined:Date.now()
        });
      }
    });
  }catch(e){
    $('privateError').textContent=e.message||'Could not join private room.';
    $('roomWaiting').classList.add('hidden');
    cleanupToMenu();
  }
}
$('createRoom').onclick=()=>privateJoin(
  String(Math.floor(100+Math.random()*900)),
  true,
  $('format').value,
  $('duration').value
);
$('joinRoom').onclick=()=>privateJoin(
  $('joinCode').value.trim(),
  false,
  2,
  14.5
);

window.addEventListener('beforeunload',()=>{
  clearInterval(clockTimer);
  if(raf)cancelAnimationFrame(raf);
  if(lobby&&db)db.removeChannel(lobby);
  if(peer)peer.close();
  stream?.getTracks().forEach(t=>t.stop());
});

addSoloMode();
login();
renderBoard();
})();

