import {configureInlineVideo,onVideoFrame,requestVideoPlayback} from './inline-video.js';
const $ = selector => document.querySelector(selector);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const screen = $('#screen');
const motion = $('#motion');
const intro = $('#intro');
let config, active, pendingIndex, videosPaused = reducedMotion.matches;
let selection = 0;
let introActive = false;
let userMotionChoice = false;
let blocked = false;

function paintMotion() {
  const playing = !videosPaused && !blocked && !!active?.ready && !active.video.paused;
  motion.setAttribute('aria-label',playing ? '暂停背景视频' : '播放背景视频');
  $('#motion-label').textContent = playing ? '暂停' : active?.loading ? '加载中…' : '播放';
  $('#motion-symbol').textContent = playing ? 'Ⅱ' : '▷';
  $('#play-overlay').hidden = !blocked;
}

function syncMotion(manual = false) {
  const shot = active;
  paintMotion();
  if (!shot) return;
  if (videosPaused || blocked || document.hidden || introActive) {
    if (shot.video) {shot.video.autoplay=false;shot.video.pause();}
    shot.attempt=undefined;
    shot.loading=false;
    paintMotion();
    return;
  }
  if (!shot.video) {
    const video = document.createElement('video');
    shot.video = video;
    configureInlineVideo(video);
    video.addEventListener('playing', () => onVideoFrame(video,()=>{
      if(shot!==active||videosPaused||blocked)return;
      shot.ready=true;
      shot.loading=false;
      video.classList.add('visible');
      $('#media-status').textContent='';
      paintMotion();
    }));
    video.addEventListener('pause',()=>{if(shot===active)paintMotion();});
    video.addEventListener('error', () => {
      video.classList.remove('visible');
      shot.ready=false;
      if(shot===active){
        blocked=true;
        $('#media-status').textContent='视频暂不可用，可点按重试';
        syncMotion();
      }
    });
    shot.node.append(video);
  }
  if (!manual&&(shot.loading||!shot.video.paused)) return;
  const attempt=shot.attempt=Symbol();
  shot.loading=true;
  paintMotion();
  requestVideoPlayback(shot.video,shot.project.video,manual)?.catch(error=>{
    if(shot!==active||attempt!==shot.attempt||error.name==='AbortError')return;
    blocked=true;
    $('#media-status').textContent='点按播放背景视频';
    syncMotion();
  });
}

function selectProject(index) {
  const token = ++selection;
  pendingIndex = index;
  if (active?.index === index) return;
  const project = config.projects[index];
  const image = new Image();
  image.alt = '';
  image.src = project.poster;
  const outgoing = active;
  outgoing?.video?.pause();
  const node = document.createElement('div');
  node.className = 'shot';
  node.append(image);
  screen.append(node);
  active = {project, node, index};
  blocked=false;
  node.getBoundingClientRect();
  node.classList.add('current');
  if (outgoing) {
    // The new opaque image dissolves over the old held frame, with no gap.
    const retire = () => setTimeout(() => {
      if (outgoing.video) {
        outgoing.video.removeAttribute('src');
        outgoing.video.load();
      }
      outgoing.node.remove();
    }, reducedMotion.matches ? 0 : 700);
    image.decode().then(retire,retire);
  }

  $('#number').textContent = String(index + 1).padStart(2, '0');
  $('#project-title').textContent = project.title;
  $('#description').textContent = project.description;
  $('#media-status').textContent = '';
  $('#projects').querySelectorAll('button').forEach((button, i) => {
    button.setAttribute('aria-pressed', String(index === i));
  });
  motion.hidden = false;
  syncMotion();
}

function startIntro(options) {
  if (!options?.video || reducedMotion.matches) return;
  try {
    if (sessionStorage.getItem('living-intro-seen')) return;
    sessionStorage.setItem('living-intro-seen', 'true');
  } catch { return; }
  const video = intro.querySelector('video');
  const skip = intro.querySelector('button');
  let timer;
  const finish = () => {
    if (!introActive) return;
    introActive = false;
    clearTimeout(timer);
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (intro.open) intro.close();
    syncMotion();
  };
  introActive = true;
  skip.addEventListener('click', finish, {once:true});
  intro.addEventListener('close', finish, {once:true});
  video.addEventListener('ended', finish, {once:true});
  video.addEventListener('error', finish, {once:true});
  video.muted = video.playsInline = true;
  intro.showModal();
  skip.focus();
  video.src = options.video;
  timer = setTimeout(finish, Math.min(options.maxSeconds || 9, 20) * 1000);
  video.play().catch(finish);
}

function toggleMotion(){
  userMotionChoice=true;
  videosPaused=!blocked&&!videosPaused&&!!active?.ready&&!active.video.paused;
  blocked=false;
  syncMotion(true);
}
motion.addEventListener('click',toggleMotion);
$('#play-overlay').addEventListener('click',toggleMotion);
document.addEventListener('visibilitychange',()=>syncMotion());
reducedMotion.addEventListener('change', () => {
  if (!userMotionChoice || reducedMotion.matches) videosPaused = reducedMotion.matches;
  if (reducedMotion.matches && intro.open) intro.close();
  syncMotion();
});
document.addEventListener('keydown', event => {
  if (!config || intro.open || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey ||
      event.target.matches('input,select,textarea,[contenteditable]') ||
      !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const last = config.projects.length;
  const index = (pendingIndex + (event.key === 'ArrowLeft' ? -1 : 1) + last) % last;
  if (event.target.closest('#projects')) $('#projects').children[index].focus();
  selectProject(index);
});
window.addEventListener('pageshow', () => { document.body.classList.remove('leaving'); syncMotion(); });
document.querySelectorAll('[data-transition]').forEach(link => link.addEventListener('click', event => {
  if (reducedMotion.matches || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  const url = event.currentTarget.href;
  document.body.classList.add('leaving');
  setTimeout(() => location.assign(url), 180);
}));

// Old deep links opened the PDF directly at the root.
if (location.pathname === '/' && /^#page-\d+$/.test(location.hash)) {
  location.replace('/portfolio' + location.hash);
} else {
  try {
    const response = await fetch('home-config.json');
    if (!response.ok) throw new Error('Project configuration unavailable');
    config = await response.json();
    config.projects.forEach((project, index) => {
      const button = document.createElement('button');
      const number = document.createElement('small');
      const title = document.createElement('span');
      number.textContent = String(index + 1).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');
      title.textContent = project.title;
      button.append(number,title);
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => selectProject(index));
      $('#projects').append(button);
    });
    $('#total').textContent = String(config.projects.length).padStart(2, '0');
    startIntro(config.intro);
    await selectProject(Math.max(0,config.projects.findIndex(p => p.id === config.defaultProject)));
  } catch (error) {
    console.error(error);
    $('#media-status').textContent = '影像暂不可用，可进入完整作品集。';
  }
}
