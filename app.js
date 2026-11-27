import { Universe, clamp } from './universe.js';
import { GestureZoom, measureGesture } from './gesture-math.js';
const $ = id => document.getElementById(id);
const zoomRange = $('zoomRange'), toast = $('toast');
let toastTimer;
function notify(message, error = false) {
  clearTimeout(toastTimer); toast.textContent = message; toast.classList.toggle('error', error); toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 6500 : 3400);
}
function fillRange(input) {
  const percent = (Number(input.value)-Number(input.min))/(Number(input.max)-Number(input.min))*100;
  input.style.setProperty('--fill', `${percent}%`);
}
let universe;
try {
  universe = new Universe($('universe'), change => {
    if (change.zoom !== undefined) {
      zoomRange.value = change.zoom; $('zoomValue').value = `${Math.exp(change.zoom).toFixed(2)}×`; fillRange(zoomRange);
    }
    if (change.message) notify(change.message);
  });
} catch (error) {
  console.error('Starfield initialization:', error);
  const p = document.createElement('p'); p.className = 'fallback-message';
  p.textContent = '星空暂时无法启动。请使用新版 Chrome 或 Edge，并检查浏览器的图形加速设置。'; document.body.append(p);
}

class HandController {
  constructor() {
    this.session=0; this.state='off'; this.stream=null; this.landmarker=null;
    this.tracker=new GestureZoom(); this.raf=null; this.lastFrame=-1; this.lastDetect=0;
    this.video=$('webcam'); this.overlay=$('handOverlay'); this.context=this.overlay.getContext('2d');
    this.loop=this.loop.bind(this);
  }
  setStatus(text) { if ($('cameraStatus').textContent!==text) $('cameraStatus').textContent=text; }
  setGesture(text) { if ($('gestureLabel').textContent!==text) $('gestureLabel').textContent=text; }
  renderState() {
    const active=this.state!=='off';
    $('cameraBtnLabel').textContent=this.state==='loading'?'取消开启':this.state==='on'?'关闭手势':'开启手势';
    $('cameraBtn').setAttribute('aria-pressed',String(active));
    $('introCameraBtn').textContent=active?'关闭手势探索 ↗':'开启手势探索 ↗';
    $('modeLabel').textContent=this.state==='loading'?'正在准备':this.state==='on'?'摄像头手势':'鼠标 / 触控';
    $('cameraCard').hidden=!active; document.body.classList.toggle('camera-active',active);
    if(!active) this.setGesture('等待双手');
  }
  async toggle() {
    if(this.state!=='off'){this.stop();return;}
    if(!universe){notify('请先恢复星空渲染，再开启手势。',true);return;}
    if(!universe.gl){this.setStatus('手势识别需要浏览器图形加速。请使用新版 Chrome 或 Edge 并启用图形加速，然后重新打开网页。');return;}
    if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){
      this.setStatus('摄像头需要 HTTPS 和新版浏览器。请打开 GitHub Pages 的 https 网址。');return;
    }
    const session=++this.session; this.state='loading'; this.renderState();
    this.setStatus('请允许摄像头访问，首次启动需加载约 18 MB 识别文件。');
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:640},height:{ideal:480},facingMode:'user',frameRate:{ideal:24,max:30}}});
      if(session!==this.session){stream.getTracks().forEach(t=>t.stop());return;}
      this.stream=stream; this.video.srcObject=stream;
      stream.getVideoTracks()[0].addEventListener('ended',()=>{
        if(this.state!=='off'){this.stop();this.setStatus('摄像头已断开，可重新开启。');}
      });
      await this.video.play(); if(session!==this.session)return;
      $('previewPlaceholder').hidden=true;this.setStatus('摄像头已就绪，正在加载本机手势识别…');
      const {FilesetResolver,HandLandmarker}=await import('./vision_bundle.mjs');
      if(session!==this.session)return;
      const files=await FilesetResolver.forVisionTasks(new URL('.',import.meta.url).href.slice(0,-1));
      if(session!==this.session)return;
      const options={baseOptions:{modelAssetPath:new URL('./hand_landmarker.task',import.meta.url).href,delegate:'GPU'},runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.55,minHandPresenceConfidence:.55,minTrackingConfidence:.55};
      let model;
      try{model=await HandLandmarker.createFromOptions(files,options);}
      catch(error){
        if(session!==this.session)return;
        console.info('GPU hand tracking unavailable; using CPU.',error);
        model=await HandLandmarker.createFromOptions(files,{...options,baseOptions:{...options.baseOptions,delegate:'CPU'}});
      }
      if(session!==this.session){model.close();return;}
      this.landmarker=model;this.state='on';this.renderState();this.recalibrate();this.lastFrame=-1;this.lastDetect=0;
      this.overlay.width=this.video.videoWidth||640;this.overlay.height=this.video.videoHeight||480;
      this.setStatus('双手拉开放大、合拢缩小；单手可用拇指与食指捏合。');
      this.raf=requestAnimationFrame(this.loop);
    }catch(error){
      if(session!==this.session)return;
      console.error('Hand tracking:',error);this.stop();
      const errors={NotAllowedError:'摄像头未获授权。请在地址栏的相机权限中选择允许，然后重新开启。',NotFoundError:'未找到摄像头。连接摄像头后重试，也可直接使用鼠标缩放。',NotReadableError:'摄像头正在被其他程序占用，或系统未允许浏览器使用摄像头。',OverconstrainedError:'摄像头不支持当前设置，请尝试另一台摄像头或更新浏览器。',SecurityError:'浏览器阻止了摄像头，请在新的 HTTPS 标签页打开网站。'};
      const message=errors[error.name]||'手势识别启动失败。请检查网络后重试；星空仍可用鼠标操作。';
      this.setStatus(message);notify(message,true);
    }
  }
  stop(){
    ++this.session;cancelAnimationFrame(this.raf);this.raf=null;this.state='off';
    if(this.stream)this.stream.getTracks().forEach(t=>t.stop());
    this.stream=null;this.video.pause();this.video.srcObject=null;
    if(this.landmarker){this.landmarker.close();this.landmarker=null;}
    this.tracker.reset();this.context.clearRect(0,0,this.overlay.width,this.overlay.height);
    $('previewPlaceholder').hidden=false;this.renderState();this.setStatus('');
    $('observationStatus').textContent=universe?.autoRotate?'宇宙正在缓慢流动':'静静看一会儿星空';
  }
  recalibrate(){this.tracker.reset();this.setGesture('保持手势，正在校准');}
  drawHands(hands){
    const ctx=this.context,w=this.overlay.width,h=this.overlay.height;ctx.clearRect(0,0,w,h);
    const links=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
    for(const hand of hands){
      ctx.strokeStyle='#d9e9bdad';ctx.lineWidth=2;ctx.beginPath();
      for(const[a,b]of links){ctx.moveTo(hand[a].x*w,hand[a].y*h);ctx.lineTo(hand[b].x*w,hand[b].y*h);}ctx.stroke();
      for(const p of hand){ctx.beginPath();ctx.arc(p.x*w,p.y*h,3,0,Math.PI*2);ctx.fillStyle='#e8f6d0';ctx.fill();}
    }
  }
  loop(now){
    if(this.state!=='on')return;this.raf=requestAnimationFrame(this.loop);
    if(document.hidden){this.tracker.reset();return;}
    if(now-this.lastDetect<66||this.video.readyState<2||this.video.currentTime===this.lastFrame)return;
    this.lastDetect=now;this.lastFrame=this.video.currentTime;
    try{
      const result=this.landmarker.detectForVideo(this.video,now);this.drawHands(result.landmarks);
      const m=measureGesture(result.landmarks,this.video.videoWidth/this.video.videoHeight);
      const update=this.tracker.update(m,universe.targetZoom,now);
      if(update.tracking&&!update.calibrating){
        universe.setZoom(update.zoom);this.setGesture(update.mode==='two'?'双手缩放中':'单手捏合缩放中');
        $('observationStatus').textContent='手势已连接 · 随心靠近';
      }else{
        this.setGesture(update.calibrating?'保持手势，正在校准':'请将手掌放入画面');
        $('observationStatus').textContent=update.calibrating?'正在校准手势':'等待你的手势';
      }
    }catch(error){console.error('Hand inference:',error);this.stop();this.setStatus('手势识别意外中断，请重新开启。鼠标操作仍然可用。');}
  }
}
const hands=new HandController();
function manualZoom(value){if(!universe)return;universe.setZoom(value);hands.tracker.reset();}
function resetView(){if(!universe)return;universe.reset();hands.recalibrate();notify('已回到最初的星空');}
$('cameraBtn').addEventListener('click',()=>hands.toggle());
$('introCameraBtn').addEventListener('click',()=>hands.toggle());
$('recalibrateBtn').addEventListener('click',()=>{hands.recalibrate();notify('保持手势片刻，以当前位置重新校准');});
zoomRange.addEventListener('input',()=>manualZoom(Number(zoomRange.value)));
$('zoomIn').addEventListener('click',()=>manualZoom((universe?.targetZoom||0)+.22));
$('zoomOut').addEventListener('click',()=>manualZoom((universe?.targetZoom||0)-.22));
$('densityRange').addEventListener('input',e=>{
  const value=Number(e.target.value);if(universe)universe.density=value;
  $('densityValue').value=value<.45?'稀疏':value<.8?'适中':'繁星';fillRange(e.target);
});
$('autoRotate').checked=universe?.autoRotate||false;
$('autoRotate').addEventListener('change',e=>{
  if(universe)universe.autoRotate=e.target.checked;
  $('observationStatus').textContent=e.target.checked?'宇宙正在缓慢流动':'静静看一会儿星空';
});
$('resetBtn').addEventListener('click',resetView);
document.querySelectorAll('[data-scene]').forEach(button=>button.addEventListener('click',()=>{
  if(!universe)return;universe.setScene(button.dataset.scene);hands.tracker.reset();
  document.querySelectorAll('[data-scene]').forEach(el=>{
    const selected=el===button;el.classList.toggle('selected',selected);el.setAttribute('aria-pressed',selected);
  });
  const scenes={galaxy:['01 / 03','SPIRAL GALAXY'],deep:['02 / 03','DEEP SPACE'],nebula:['03 / 03','COSMIC NEBULA']};
  [$('sceneIndex').textContent,$('sceneSubtitle').textContent]=scenes[button.dataset.scene];
}));
const help=$('helpDialog');
$('helpBtn').addEventListener('click',()=>help.showModal());
$('helpCameraBtn').addEventListener('click',()=>{help.close();if(hands.state==='off')hands.toggle();});
help.addEventListener('click',e=>{
  const rect=help.getBoundingClientRect();
  if(e.target===help&&(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom))help.close();
});
function immersive(value){document.body.classList.toggle('immersive',value);$('restoreBtn').hidden=!value;}
$('hideBtn').addEventListener('click',()=>immersive(true));
$('restoreBtn').addEventListener('click',()=>immersive(false));
async function fullscreen(){
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();
    else notify('这个浏览器不支持网页全屏，可使用沉浸模式。');
  }catch(error){notify('浏览器暂未允许全屏，可使用沉浸模式。');}
}
$('fullscreenBtn').addEventListener('click',fullscreen);
document.addEventListener('fullscreenchange',()=>{$('fullscreenBtn').setAttribute('aria-label',document.fullscreenElement?'退出全屏':'进入全屏');});
document.addEventListener('keydown',e=>{
  if(e.target.closest('input,textarea,select')||e.ctrlKey||e.metaKey||e.altKey||help.open)return;
  const key=e.key.toLowerCase();
  if(['+','=','-','_','arrowup','arrowdown','arrowleft','arrowright'].includes(key))e.preventDefault();
  if(key==='h')immersive(!document.body.classList.contains('immersive'));
  if(key==='escape')immersive(false);
  if(key==='f')fullscreen();if(key==='r')resetView();if(key==='?')help.showModal();
  if(!universe)return;
  if(key==='+'||key==='=')manualZoom(universe.targetZoom+.16);
  if(key==='-'||key==='_')manualZoom(universe.targetZoom-.16);
  if(key==='arrowleft')universe.targetYaw-=.12;
  if(key==='arrowright')universe.targetYaw+=.12;
  if(key==='arrowup')universe.targetPitch=clamp(universe.targetPitch-.12,-1.5,1.5);
  if(key==='arrowdown')universe.targetPitch=clamp(universe.targetPitch+.12,-1.5,1.5);
});
universe?.canvas.addEventListener('wheel',()=>hands.tracker.reset(),{passive:true});
universe?.canvas.addEventListener('pointerdown',()=>hands.tracker.reset());
addEventListener('pagehide',()=>hands.stop());fillRange(zoomRange);fillRange($('densityRange'));
