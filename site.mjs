const header = document.querySelector('header');
const toggle = header.querySelector('.menu');
const groups = [...header.querySelectorAll('.group')];
const narrow = matchMedia('(max-width: 1060px)');
const open = el => el.getAttribute('aria-expanded') === 'true';
const menuOpen = () => open(toggle);
const day = header.querySelector('.day');
const timer = day.querySelector('time');

// A local-day countdown, independent of the ranking service and polling schedule.
function tick() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24,0,0,0);
  const seconds = Math.ceil((midnight - now) / 1000);
  timer.textContent = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
    .map(n => String(n).padStart(2,'0')).join(':');
}
tick();
setInterval(() => { if (!document.hidden) tick(); },1000);
document.addEventListener('visibilitychange',tick);

let shortcutsOpen = true;
function expand(selected) {
  for (const group of groups) {
    const visible = group === selected || (group === day && menuOpen() && shortcutsOpen);
    group.querySelector('button').setAttribute('aria-expanded',String(visible));
    group.querySelector('.children').hidden = !visible;
  }
  header.classList.toggle('expanded',!!selected && !menuOpen());
}
function menu(visible) {
  shortcutsOpen = true;
  toggle.setAttribute('aria-expanded',String(visible));
  document.body.classList.toggle('menu-open',visible);
  for (const el of document.querySelectorAll('main,footer')) el.inert = visible;
  expand(null);
}
toggle.addEventListener('click',() => menu(!menuOpen()));
narrow.addEventListener('change',() => menu(false));
for (const group of groups) {
  const button = group.querySelector('button');
  group.addEventListener('pointerenter', e => {
    if (!narrow.matches && e.pointerType === 'mouse') expand(group);
  });
  group.addEventListener('pointerleave', e => {
    if (!narrow.matches && e.pointerType === 'mouse' && !group.matches(':focus-within')) expand(null);
  });
  button.addEventListener('click',e => {
    if (group === day && menuOpen()) {
      shortcutsOpen = !shortcutsOpen;
      expand(null);
      return;
    }
    const hover = !narrow.matches && e.pointerType === 'mouse';
    expand(hover || !open(button) ? group : null);
  });
  button.addEventListener('keydown',e => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    expand(group);
    group.querySelector('a').focus();
  });
  group.addEventListener('focusout',e => {
    if (!group.contains(e.relatedTarget) && open(button)) expand(null);
  });
}
header.addEventListener('click',e => {
  if (e.target.closest('a') || e.target.id === 'language') {
    if (menuOpen()) toggle.focus({preventScroll:true});
    menu(false);
  }
});
document.addEventListener('pointerdown',e => {
  if (!header.contains(e.target)) expand(null);
});
document.addEventListener('keydown',e => {
  if (e.key !== 'Escape') return;
  if (menuOpen()) {
    menu(false);
    toggle.focus();
  } else {
    const button = header.querySelector('.group button[aria-expanded=true]');
    expand(null);
    button?.focus();
  }
});

let last = window.scrollY;
window.addEventListener('scroll',() => {
  const y = Math.max(0,window.scrollY);
  if (menuOpen() || (Math.abs(y-last) < 5 && y > 0)) return;
  const hide = y > header.offsetHeight && y > last;
  if (hide && !header.classList.contains('away')) {
    expand(null);
    if (header.contains(document.activeElement)) document.activeElement.blur();
  }
  header.classList.toggle('away',hide);
  last = y;
},{passive:true});
header.addEventListener('focusin',() => header.classList.remove('away'));

if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.classList.replace('waiting','entered');
      observer.unobserve(target);
    }
  }, {rootMargin:'0px 0px 8% 0px'});
  for (const el of document.querySelectorAll('.scene,.reveal')) {
    el.classList.add('waiting');
    observer.observe(el);
  }
}
