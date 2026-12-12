const $ = selector => document.querySelector(selector);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const screen = $('#screen');
const motion = $('#motion');
const intro = $('#intro');
let config, active, pendingIndex, videosPaused = reducedMotion.matches;
let selection = 0;
let introActive = false;
let userMotionChoice = false;

function syncMotion() {
  const playing = active && !videosPaused && !document.hidden && !introActive;
  motion.setAttribute('aria-label', videosPaused ? '播放背景视频' : '暂停背景视频');
  $('#motion-label').textContent = videosPaused ? '播放' : '暂停';
  $('#motion-symbol').textContent = videosPaused ? '▷' : 'Ⅱ';
  if (!active) return;
  const shot = active;
  if (!playing) {
    shot.video?.pause();
    return;
  }
  if (!shot.video) {
    const video = document.createElement('video');
    shot.video = video;
    video.muted = video.defaultMuted = video.loop = video.playsInline = true;
    video.addEventListener('playing', () => {
      if (shot === active) {
        $('#media-status').textContent = '';
        // Keep the poster in place until a decoded frame is ready to display.
        const reveal = () => { if (shot === active) video.classList.add('visible'); };
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(reveal);
        else reveal();
      }
    });
    video.addEventListener('error', () => {
      video.classList.remove('visible');
      if (shot === active) $('#media-status').textContent = '当前显示静态图';
    });
    shot.node.append(video);
    video.src = shot.project.video;
  }
  shot.video.play().catch(error => {
    if (shot === active && !videosPaused && !document.hidden && error.name !== 'AbortError') {
      $('#media-status').textContent = '当前显示静态图';
      videosPaused = true;
      syncMotion();
    }
  });
}

async function selectProject(index) {
  const token = ++selection;
  pendingIndex = index;
  if (active?.index === index) return;
  const project = config.projects[index];
  const image = new Image();
  image.alt = '';
  image.src = project.poster;
  try { await image.decode(); }
  catch {
    if (token !== selection) return;
    if (active) {
      pendingIndex = active.index;
      $('#media-status').textContent = '预览图暂不可用';
      return;
    }
  }
  if (token !== selection) return;

  const outgoing = active;
  outgoing?.video?.pause();
  const node = document.createElement('div');
  node.className = 'shot';
  node.append(image);
  screen.append(node);
  active = {project, node, index};
  node.getBoundingClientRect();
  node.classList.add('current');
  if (outgoing) {
    // The new opaque image dissolves over the old held frame, with no gap.
    setTimeout(() => {
      if (outgoing.video) {
        outgoing.video.removeAttribute('src');
        outgoing.video.load();
      }
      outgoing.node.remove();
    }, reducedMotion.matches ? 0 : 700);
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

motion.addEventListener('click', () => {
  userMotionChoice = true;
  videosPaused = !videosPaused;
  syncMotion();
});
document.addEventListener('visibilitychange', syncMotion);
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
