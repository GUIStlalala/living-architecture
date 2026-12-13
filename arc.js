import {pdfSource,showPreview} from './pdf-loading.js';
import {configureInlineVideo,onVideoFrame,requestVideoPlayback} from './inline-video.js';
const $ = id => document.getElementById(id);
const stage = $('stage'), viewport = $('viewport');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const sheets = [];
let selected = 0, reading = false, zoom = 1, pageWidth = 1;
const touch = matchMedia("(pointer: coarse)").matches;
let blocked = false, pdfFailure = false, renderDelay;
const source = pdfSource({icc:true,onStatus(text,failed){
  pdfFailure=failed;
  $("retry-pdf").hidden=!failed;
  if(reading||failed) $("status").textContent=text;
}});
let paused = reduced.matches, settled = false;
let settleTimer, renderTimer, layoutVersion = 0, rendering = false, renderPending = false;
let drag = null, suppressClick = false;
const sideScale = .81;
let reach = 1;
let wheel = null;
let reducedWheelTime = -Infinity;
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));

function makeOverlay(config, sheet) {
  const rect = config.pdfRect;
  const el = document.createElement('div');
  el.className = 'motion';
  el.dataset.video = config.id;
  const setRect = (node, values) => {
    for (const [key,value] of Object.entries(values)) node.style[key] = value * 100 + '%';
  };
  setRect(el,{left:rect.x/sheet.width,top:rect.y/sheet.height,width:rect.width/sheet.width,height:rect.height/sheet.height});
  const video = document.createElement('video');
  video.preload = 'none';
  configureInlineVideo(video,{loop:config.loop});
  video.style.objectFit = config.fit;
  video.style.objectPosition = config.objectPosition;
  if (config.sourceInset) video.style.objectViewBox = 'inset(' + config.sourceInset.map(n=>n+'%').join(' ') + ')';
  video.setAttribute('aria-hidden','true');
  el.append(video);
  const captions = (config.pdfCaptions || []).map(([x,y,w,h]) => {
    const patch = document.createElement('canvas');
    patch.className = 'caption-patch';
    setRect(patch,{left:(x-rect.x)/rect.width,top:(y-rect.y)/rect.height,width:w/rect.width,height:h/rect.height});
    el.append(patch);
    return {patch,rect:[x/sheet.width,y/sheet.height,w/sheet.width,h/sheet.height]};
  });
  const media = {config,el,video,captions,ready:false,failed:false,playing:false};
  video.addEventListener('playing', () => {
    const reveal = () => {
      media.ready = true;
      paintMotion(media);
      paintControls();
    };
    onVideoFrame(video,reveal);
  });
  video.addEventListener('error', () => {
    media.failed = true;
    paintMotion(media);
    if (sheet === sheets[selected]) {
      blocked=true;
      $('status').textContent = '动态影像暂不可用，可点按重试。';
      syncMotion();
    }
  });
  sheet.el.append(el);
  return media;
}

function paintMotion(media) {
  const awake = media.playing && media.ready && !media.failed;
  media.video.classList.toggle('awake',awake);
  media.el.classList.toggle('live',awake);
}

function paintControls(){
  const media=sheets[selected]?.media||[];
  const playing=!blocked&&!paused&&media.some(item=>item.ready&&item.playing&&!item.video.paused);
  const loading=!playing&&!blocked&&!paused&&media.some(item=>item.playing);
  $('motion').textContent=playing?'暂停动态':loading?'加载中…':'播放动态';
  $('motion').setAttribute('aria-pressed',String(!playing));
  $('play-overlay').hidden=!blocked;
  $('motion').classList.toggle('overlay-active',blocked);
}

function syncMotion(manual=false) {
  for (const [index,sheet] of sheets.entries()) {
    const hasPage = sheet.rendered || sheet.el.classList.contains('preview-visible');
    const shouldPlay = settled && hasPage && index===selected && !paused && !blocked && !document.hidden;
    for (const media of sheet.media) {
      const {video,config} = media;
      if (Math.abs(index-selected)>1 && video.hasAttribute('src')) {
        media.playing=media.ready=false;
        video.autoplay=false;
        video.pause();
        video.removeAttribute('src');
        video.load();
        paintMotion(media);
        continue;
      }
      if(manual&&index===selected)media.failed=false;
      const play = shouldPlay && !media.failed && (!media.captions.length || sheet.rendered || media.captions[0].patch.width>1);
      if (media.playing === play && !(manual&&play&&video.paused)) continue;
      media.playing = play;
      paintMotion(media);
      const attempt=media.attempt=Symbol();
      if (!play) {video.autoplay=false;video.pause();continue;}
      requestVideoPlayback(video,config.src,manual)?.catch(error => {
        if (error.name === 'AbortError' || !media.playing || attempt!==media.attempt) return;
        media.playing = false;
        video.autoplay=false;
        video.pause();
        blocked = true;
        if(error.name!=='NotAllowedError')$('status').textContent = '动态影像暂不可用，可点按重试。';
        syncMotion();
      });
    }
  }
  paintControls();
}

function mount(item,dim,videos) {
  const el = document.createElement('article');
  el.className = 'sheet';
  el.dataset.pdfPage = item.page;
  el.setAttribute('aria-label','PDF 第 '+item.page+' 页');
  el.style.setProperty('--ratio',dim.width+'/'+dim.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  el.append(canvas);
  const sheet = {...item,width:dim.width,height:dim.height,el,canvas,rendered:false,renderWidth:0};
  sheet.media = videos.filter(v=>v.page===item.page).map(v=>makeOverlay(v,sheet));
  const target = document.createElement('button');
  target.type = 'button';
  target.className = 'sheet-target';
  const index = sheets.length;
  target.addEventListener('click', () => {
    if (suppressClick) return;
    if (index===selected) setReading(true);
    else choose(index);
  });
  sheet.target = target;
  el.append(target);
  stage.append(el);
  sheets.push(sheet);

  const jump = document.createElement('button');
  jump.type = 'button';
  jump.textContent = String(index+1).padStart(2,'0');
  jump.setAttribute('aria-label','浏览 PDF 第 '+item.page+' 页 · '+item.subject);
  jump.addEventListener('click',()=>choose(index));
  $('pager').append(jump);
}

function place() {
  if (!sheets.length) return;
  const width = viewport.clientWidth;
  const ratio = sheets[selected].width / sheets[selected].height;
  const readerHeight = Math.max(270, innerHeight-265);
  const wide = width > 740;
  const fitted = Math.min(width-(wide?64:28),1820,(readerHeight-38)*ratio);
  const stageHeight = viewport.clientHeight;
  const spreadWidth = Math.min(width*(wide ? .54 : touch ? .87 : .69), 1280);
  const cardWidth = sheet => Math.floor(Math.max(1,Math.min(spreadWidth,(stageHeight-46)*sheet.width/sheet.height)));
  pageWidth = reading ? Math.floor(fitted*zoom) : cardWidth(sheets[selected]);
  reach = Math.min(width*(wide ? .254 : touch ? .43 : .296),spreadWidth*.73);
  const readingHeight = Math.max(readerHeight, Math.ceil(pageWidth/ratio)+38);
  stage.style.setProperty('--stage-width',reading?Math.max(width,pageWidth+32)+'px':'100%');
  stage.style.setProperty('--stage-height',readingHeight+'px');
  for (const [i,sheet] of sheets.entries()) {
    const delta = i-selected;
    if (Math.abs(delta)<=(wheel?2:1)) showPreview(sheet,'arc',sheet.page,()=>{
      if(!sheet.rendered) drawCaptions(sheet,sheet.el.querySelector('.page-preview'));
      syncMotion();
    });
    sheet.cssWidth = reading && delta===0 ? pageWidth : cardWidth(sheet);
    sheet.el.style.setProperty('--page-width',sheet.cssWidth+'px');
    sheet.el.classList.toggle('center',delta===0);
    sheet.target.disabled = reading || Math.abs(delta)>1;
    sheet.target.setAttribute('aria-label',(delta===0?'展开阅读：':'切换至：')+sheet.title+' · '+sheet.subject);
    sheet.el.setAttribute('aria-hidden',String(Math.abs(delta)>1||(reading&&delta!==0)));
    $('pager').children[i].setAttribute('aria-current',String(delta===0));
    if (Math.abs(delta)>(wheel?2:1) && sheet.rendered) {
      sheet.canvas.width = sheet.canvas.height = 1;
      const preview=sheet.el.querySelector('.preview-ready');
      if(preview) drawCaptions(sheet,preview);
      sheet.rendered = false;
      sheet.renderWidth = 0;
      delete sheet.el.dataset.pixels;
    }
  }
  pose(wheel?.position ?? selected);
  const current = sheets[selected];
  $('position').textContent = String(selected+1).padStart(2,'0')+' / '+String(sheets.length).padStart(2,'0')+'　·　PDF '+current.page;
  $('current-title').textContent = current.title;
  $('subject').textContent = current.subject+(current.printed?' · 印刷页 '+current.printed:'');
  $('prev').disabled = selected===0;
  $('next').disabled = selected===sheets.length-1;
  $('zoom-in').disabled = zoom>=2;
  $('zoom-out').disabled = zoom<=1;
  $('zoom-value').textContent = Math.round(zoom*100)+'%';
}

function pose(position) {
  for (const [i,sheet] of sheets.entries()) {
    const delta = i-position, distance = Math.abs(delta);
    const visible = distance < (wheel ? 1.92 : 1.01);
    if (!visible && sheet.el.dataset.distance==='far') continue;
    sheet.el.dataset.distance = visible ? i===selected?'center':'near' : 'far';
    const bend = clamp(delta,-1.4,1.4);
    sheet.el.style.zIndex = String(1000-Math.round(distance*100));
    sheet.el.style.setProperty('--x',reach*(delta+Math.sign(delta)*Math.max(0,distance-1)*.24)+'px');
    sheet.el.style.setProperty('--y',sheet.cssWidth*sheet.height/sheet.width*.13*Math.abs(bend)+'px');
    sheet.el.style.setProperty('--yaw',-13*bend+'deg');
    sheet.el.style.setProperty('--tilt',5*bend+'deg');
    sheet.el.style.setProperty('--scale',1-(1-sideScale)*Math.abs(bend));
  }
}

function targetWidth(sheet, distance) {
  const width = distance ? Math.ceil(sheet.cssWidth*sideScale) : sheet.cssWidth;
  const height = width*sheet.height/sheet.width;
  const limit=touch?8:24;
  const scale = Math.min(Math.max(2,devicePixelRatio||1), (touch?4096:16384)/Math.max(width,height),Math.sqrt(limit*1024*1024/(width*height)));
  return Math.ceil(width*scale);
}

async function renderSheet(sheet,width,version) {
  if (sheet.renderWidth===width || (wheel && sheet.rendered)) return;
  const pdf=await source.open();
  const page = await pdf.getPage(sheet.page);
  if (version!==layoutVersion) return;
  const v = page.getViewport({scale:width/page.getViewport({scale:1}).width});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(v.width);
  canvas.height = Math.ceil(v.height);
  await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;
  if (version!==layoutVersion) return;
  sheet.canvas.replaceWith(canvas);
  sheet.canvas = canvas;
  sheet.renderWidth = width;
  sheet.rendered = true;
  sheet.el.dataset.pixels = canvas.width;
  drawCaptions(sheet,canvas);
  page.cleanup();
  if(reading && sheet===sheets[selected]) $('status').textContent='';
  syncMotion();
}
function drawCaptions(sheet,image) {
  const iw=image.naturalWidth||image.width, ih=image.naturalHeight||image.height;
  for (const media of sheet.media) for(const {patch,rect:[x,y,w,h]} of media.captions) {
    patch.width=Math.ceil(w*iw);
    patch.height=Math.ceil(h*ih);
    patch.getContext('2d').drawImage(image,x*iw,y*ih,w*iw,h*ih,0,0,patch.width,patch.height);
  }
}

function queueRender() {
  ++layoutVersion;
  clearTimeout(renderDelay);
  if(wheel||!settled||pdfFailure) return;
  renderDelay=setTimeout(()=>{
    renderPending=true;
    if(!rendering) void runRender();
  },reading?0:650);
}

async function runRender() {
  rendering=true;
  try {
    while(renderPending) {
      renderPending=false;
      const sheet=sheets[selected], version=layoutVersion;
      if(!wheel&&settled) await renderSheet(sheet,targetWidth(sheet,0),version);
    }
  } catch(error) {
    pdfFailure=true;
    $('retry-pdf').hidden=false;
    $('status').textContent='高清 PDF 暂未加载，仍可浏览页面预览。';
  } finally {rendering=false;}
}

function choose(index, initial = false) {
  if (!sheets[index] || (!initial && index===selected && !wheel)) return;
  const jump = Math.abs(index-selected)>2;
  endWheel();
  selected = index;
  settled = initial || jump;
  clearTimeout(settleTimer);
  blocked=false;
  if(!pdfFailure) $('status').textContent = '';
  if (jump) stage.classList.add('jumping');
  place();
  if (jump) {
    stage.getBoundingClientRect();
    stage.classList.remove('jumping');
  }
  syncMotion();
  queueRender();
  if (!settled) {
    settleTimer = setTimeout(() => {settled=true;syncMotion();queueRender();},reduced.matches?0:570);
  }
}

function endWheel() {
  if (!wheel) return;
  cancelAnimationFrame(wheel.frame);
  wheel = null;
  stage.classList.remove('wheeling');
}

function advanceWheel(now) {
  const dt = Math.min(32,now-wheel.lastFrame);
  wheel.lastFrame = now;
  const idle = now-wheel.lastInput > 135;
  const target = idle ? Math.round(wheel.target) : wheel.target;
  const remaining = target-wheel.position;
  const step = (1-Math.exp(-dt/83))*remaining;
  wheel.position += clamp(step,-dt*.006,dt*.006);
  if (idle && Math.abs(remaining)<.014) {
    selected = target;
    pose(target);
    endWheel();
    settled = true;
    place();
    queueRender();
    syncMotion();
    return;
  }
  const nearest = Math.round(wheel.position);
  if (nearest!==selected) {
    selected = nearest;
    place();
    queueRender();
  } else pose(wheel.position);
  wheel.frame = requestAnimationFrame(advanceWheel);
}

viewport.addEventListener('wheel',event=>{
  if (reading || drag || !sheets.length || event.ctrlKey || event.metaKey) return;
  const mode = event.deltaMode;
  const unit = mode===1 ? 40 : mode===2 ? 135 : 1;
  const delta = Math.abs(event.deltaY)>=Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  if (!delta) return;
  event.preventDefault();
  const input = Math.sign(delta)*clamp(Math.abs(delta)*unit/145,mode===0?0:.68,.9);
  if (reduced.matches) {
    const now = performance.now();
    if (now-reducedWheelTime<350) return;
    reducedWheelTime = now;
    choose(clamp(selected+Math.sign(input),0,sheets.length-1));
    return;
  }
  let position = wheel?.position ?? selected;
  if (!wheel && !settled) {
    const card = sheets[selected].el;
    const transform = new DOMMatrixReadOnly(getComputedStyle(card).transform);
    position = clamp(selected-(transform.m41+card.offsetWidth/2)/reach,0,sheets.length-1);
  }
  const target = clamp(clamp((wheel?.target ?? position)+input,position-1.38,position+1.38),0,sheets.length-1);
  if (!wheel) {
    if (target===position) return;
    clearTimeout(settleTimer);
    settled = false;
    syncMotion();
    const now = performance.now();
    wheel = {position,target,lastFrame:now,lastInput:now,frame:requestAnimationFrame(advanceWheel)};
    stage.classList.add('wheeling');
    pose(position);
    queueRender();
  } else {
    wheel.target = target;
    wheel.lastInput = performance.now();
  }
},{passive:false});

function setReading(on) {
  if (!sheets.length || on===reading) return;
  if (wheel) {
    endWheel();
    settled = true;
  }
  reading = on;
  zoom = 1;
  document.body.classList.toggle('reading',on);
  $('read').hidden = on;
  $('close-reader').hidden = !on;
  $('zoom').hidden = !on;
  $('mode-label').textContent = on?'高清阅读':'轮播浏览';
  updateHint();
  viewport.scrollTo(0,0);
  place();
  queueRender();
  syncMotion();
  (on?$('close-reader'):sheets[selected].target).focus({preventScroll:true});
}

function updateHint(){
  $('hint').textContent=touch
    ? (reading?'点按箭头翻页，或返回画廊。':'左右滑动切换，轻点中央页面进入高清阅读。')
    : (reading?'← → 翻页 · Esc 返回轮播 · 放大后可滚动查看。':'滚轮、拖动或按 ← → 切换，点击居中页进入高清阅读。');
}

function changeZoom(amount) {
  zoom = Math.max(1,Math.min(2,zoom+amount));
  place();
  queueRender();
}

stage.addEventListener('pointerdown', event => {
  if (reading || event.button!==0 || !sheets.length) return;
  if (wheel) choose(selected);
  suppressClick = false;
  drag = {id:event.pointerId,start:event.clientX,dx:0,moved:false};
});
stage.addEventListener('pointermove', event => {
  if (!drag || event.pointerId!==drag.id) return;
  drag.dx = event.clientX-drag.start;
  if (Math.abs(drag.dx)>8 && !drag.moved) {
    drag.moved = true;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('dragging');
  }
  if (drag.moved) stage.style.setProperty('--drag',Math.round(drag.dx*.64)+'px');
});
function endDrag(event) {
  if (!drag || event.pointerId!==drag.id) return;
  const {dx,moved} = drag;
  drag = null;
  if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
  stage.classList.remove('dragging');
  stage.style.removeProperty('--drag');
  if (!moved) return;
  suppressClick = true;
  setTimeout(()=>{suppressClick=false;},0);
  if (event.type==='pointerup' && Math.abs(dx)>Math.min(80,pageWidth*.12)) choose(selected+(dx<0?1:-1));
}
stage.addEventListener('pointerup',endDrag);
stage.addEventListener('pointercancel',endDrag);
stage.addEventListener('pointerleave',()=>{if (drag&&!drag.moved) drag=null;});
stage.addEventListener('dragstart', event=>event.preventDefault());

$('prev').addEventListener('click',()=>choose(selected-1));
$('next').addEventListener('click',()=>choose(selected+1));
$('read').addEventListener('click',()=>setReading(true));
$('close-reader').addEventListener('click',()=>setReading(false));
$('zoom-out').addEventListener('click',()=>changeZoom(-.25));
$('zoom-in').addEventListener('click',()=>changeZoom(.25));
function toggleMotion(){
  paused=!blocked&&!paused&&sheets[selected].media.some(item=>item.ready&&item.playing&&!item.video.paused);
  blocked=false;
  if(!pdfFailure)$('status').textContent='';
  syncMotion(true);
}
$('motion').addEventListener('click',toggleMotion);
$('play-overlay').addEventListener('click',toggleMotion);
$('retry-pdf').addEventListener('click',()=>{pdfFailure=false;$('retry-pdf').hidden=true;queueRender();});
document.addEventListener('visibilitychange',()=>syncMotion());
reduced.addEventListener('change',()=>{
  if (!reduced.matches) return;
  paused = true;
  if (wheel) choose(selected);
  syncMotion();
});
document.addEventListener('keydown',event=>{
  if (event.altKey||event.ctrlKey||event.metaKey||event.target.matches('input,textarea,select,[contenteditable]')) return;
  if (event.key==='Escape'&&reading) setReading(false);
  if (['ArrowLeft','ArrowRight'].includes(event.key)) {
    event.preventDefault();
    choose(selected+(event.key==='ArrowLeft'?-1:1));
  }
});
window.addEventListener('resize',()=>{
  place();
  clearTimeout(renderTimer);
  renderTimer=setTimeout(queueRender,140);
});
function watchDpr() {
  matchMedia('(resolution: '+devicePixelRatio+'dppx)').addEventListener('change',()=>{
    queueRender();
    watchDpr();
  },{once:true});
}

try {
  const [contents,dimensions,videos] = await Promise.all(['arc-config.json','pages.json','videos.json'].map(async path=>{
    const response = await fetch(path);
    if (!response.ok) throw new Error(path+' unavailable');
    return response.json();
  }));
  const metadata=new Map(contents.map(item=>[item.page,item]));
  for(const dim of dimensions) {
    const {page}=dim;
    const label = metadata.get(page) ?? {page,title:'作品集',subject:'PDF 第 '+page+' 页'};
    mount(label,dim,videos);
  }
  updateHint();
  choose(0,true);
  watchDpr();
  $('read').disabled = $('motion').disabled = false;
} catch (error) {
  console.error(error);
  $('status').textContent = '轮播暂不可用，可从导航打开完整作品集。';
}
