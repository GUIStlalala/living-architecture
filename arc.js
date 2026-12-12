import {getDocument,GlobalWorkerOptions} from './vendor/pdf.mjs';

const asset = name => new URL('./vendor/' + name, import.meta.url).href;
GlobalWorkerOptions.workerSrc = asset('pdf.worker.mjs');
const $ = id => document.getElementById(id);
const stage = $('stage'), viewport = $('viewport');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const sheets = [];
let pdf, selected = 0, reading = false, zoom = 1, pageWidth = 1;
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
  video.muted = video.defaultMuted = video.playsInline = true;
  video.loop = config.loop;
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
    };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(reveal);
    else reveal();
  });
  video.addEventListener('error', () => {
    media.failed = true;
    paintMotion(media);
    if (sheet === sheets[selected]) $('status').textContent = '部分动态影像暂不可用，保留 PDF 原图。';
  });
  sheet.el.append(el);
  return media;
}

function paintMotion(media) {
  const awake = media.playing && media.ready && !media.failed;
  media.video.classList.toggle('awake',awake);
  media.el.classList.toggle('live',awake);
}

function syncMotion() {
  for (const [index,sheet] of sheets.entries()) {
    const shouldPlay = settled && sheet.rendered && index === selected && !paused && !document.hidden;
    for (const media of sheet.media) {
      const {video,config} = media;
      const play = shouldPlay && !media.failed &&
        (media.playing || sheet.renderWidth >= targetWidth(sheet,0));
      if (media.playing === play) continue;
      media.playing = play;
      paintMotion(media);
      if (!play) {video.pause();continue;}
      if (!video.hasAttribute('src')) video.src = config.src;
      video.play().catch(error => {
        if (error.name === 'AbortError' || !media.playing) return;
        media.playing = false;
        paused = true;
        $('status').textContent = '当前显示 PDF 原图，可点击「播放动态」。';
        syncMotion();
      });
    }
  }
  $('motion').textContent = paused ? '播放动态' : '暂停动态';
  $('motion').setAttribute('aria-pressed',String(paused));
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
  const spreadWidth = Math.min(width*(wide?.54:.69), 1280);
  const cardWidth = sheet => Math.floor(Math.max(1,Math.min(spreadWidth,(stageHeight-46)*sheet.width/sheet.height)));
  pageWidth = reading ? Math.floor(fitted*zoom) : cardWidth(sheets[selected]);
  reach = Math.min(width*(wide?.254:.296),spreadWidth*.73);
  const readingHeight = Math.max(readerHeight, Math.ceil(pageWidth/ratio)+38);
  stage.style.setProperty('--stage-width',reading?Math.max(width,pageWidth+32)+'px':'100%');
  stage.style.setProperty('--stage-height',readingHeight+'px');
  for (const [i,sheet] of sheets.entries()) {
    const delta = i-selected;
    sheet.cssWidth = reading && delta===0 ? pageWidth : cardWidth(sheet);
    sheet.el.style.setProperty('--page-width',sheet.cssWidth+'px');
    sheet.el.classList.toggle('center',delta===0);
    sheet.target.disabled = reading || Math.abs(delta)>1;
    sheet.target.setAttribute('aria-label',(delta===0?'展开阅读：':'切换至：')+sheet.title+' · '+sheet.subject);
    sheet.el.setAttribute('aria-hidden',String(Math.abs(delta)>1||(reading&&delta!==0)));
    $('pager').children[i].setAttribute('aria-current',String(delta===0));
    if (Math.abs(delta)>(wheel?2:1) && sheet.rendered) {
      sheet.canvas.width = sheet.canvas.height = 1;
      for (const media of sheet.media) for (const {patch} of media.captions) patch.width=patch.height=1;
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
  const scale = Math.min(Math.max(2,devicePixelRatio||1),16384/Math.max(width,height),Math.sqrt(24*1024*1024/(width*height)));
  return Math.ceil(width*scale);
}

async function renderSheet(sheet,width,version) {
  if (sheet.renderWidth===width || (wheel && sheet.rendered)) return;
  const page = await pdf.getPage(sheet.page);
  if (version!==layoutVersion && (!wheel || Math.abs(sheet.page-sheets[selected].page)>2)) return;
  const v = page.getViewport({scale:width/page.getViewport({scale:1}).width});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(v.width);
  canvas.height = Math.ceil(v.height);
  await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;
  if (version!==layoutVersion && (!wheel || Math.abs(sheet.page-sheets[selected].page)>2)) return;
  sheet.canvas.replaceWith(canvas);
  sheet.canvas = canvas;
  sheet.renderWidth = width;
  sheet.rendered = true;
  sheet.el.dataset.pixels = canvas.width;
  for (const media of sheet.media) {
    for (const {patch,rect:[x,y,w,h]} of media.captions) {
      patch.width = Math.ceil(w*canvas.width);
      patch.height = Math.ceil(h*canvas.height);
      patch.getContext('2d').drawImage(canvas,x*canvas.width,y*canvas.height,w*canvas.width,h*canvas.height,0,0,patch.width,patch.height);
    }
  }
  syncMotion();
}

function queueRender() {
  ++layoutVersion;
  renderPending = true;
  if (!rendering) runRender();
}

async function runRender() {
  rendering = true;
  try {
    while (renderPending) {
      renderPending = false;
      const version = layoutVersion;
      const direction = Math.sign(wheel?.target-selected)||1;
      const neighbors = wheel ? [direction,-direction,2*direction,-2*direction] : [-1,1];
      const indices = [selected,...(reading?[]:neighbors.map(offset=>selected+offset))].filter(i=>sheets[i]);
      for (const i of indices) {
        if (version!==layoutVersion) break;
        await renderSheet(sheets[i],targetWidth(sheets[i],wheel || Math.abs(i-selected)),version);
      }
    }
  } catch (error) {
    console.error(error);
    $('status').textContent = '页面渲染失败，可打开完整作品集阅读。';
  } finally {rendering = false;}
}

function choose(index, initial = false) {
  if (!sheets[index] || (!initial && index===selected && !wheel)) return;
  const jump = Math.abs(index-selected)>2;
  endWheel();
  selected = index;
  settled = initial || jump;
  clearTimeout(settleTimer);
  $('status').textContent = '';
  if (jump) stage.classList.add('jumping');
  place();
  if (jump) {
    stage.getBoundingClientRect();
    stage.classList.remove('jumping');
  }
  syncMotion();
  queueRender();
  if (!settled) {
    settleTimer = setTimeout(() => {settled=true;syncMotion();},reduced.matches?0:570);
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
  $('hint').textContent = on?'← → 翻页 · Esc 返回轮播 · 放大后可滚动查看。':'滚轮、拖动或按 ← → 切换，点击居中页进入高清阅读。';
  viewport.scrollTo(0,0);
  place();
  queueRender();
  syncMotion();
  (on?$('close-reader'):sheets[selected].target).focus({preventScroll:true});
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
$('motion').addEventListener('click',()=>{paused=!paused;$('status').textContent='';syncMotion();});
document.addEventListener('visibilitychange',syncMotion);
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
  // This folder serves the source PDF's OutputIntent at PDF.js's fixed CMYK profile filename.
  pdf = await getDocument({url:'assets/portfolio.pdf',cMapUrl:asset('cmaps/'),cMapPacked:true,
    standardFontDataUrl:asset('standard_fonts/'),wasmUrl:asset('wasm/'),iccUrl:asset('arc-icc/'),disableStream:true,
    disableAutoFetch:true,rangeChunkSize:262144}).promise;
  const metadata = new Map(contents.map(item=>[item.page,item]));
  for (let page=1;page<=pdf.numPages;page++) {
    const dim = dimensions.find(item=>item.page===page);
    if (!dim) throw new Error('缺少 PDF 页面尺寸：'+page);
    const label = metadata.get(page) ?? {page,title:'作品集',subject:'PDF 第 '+page+' 页'};
    mount(label,dim,videos);
  }
  choose(0,true);
  watchDpr();
  $('read').disabled = $('motion').disabled = false;
} catch (error) {
  console.error(error);
  $('status').textContent = '轮播暂不可用，可从导航打开完整作品集。';
}
