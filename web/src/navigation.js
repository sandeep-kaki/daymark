import { installDockOptics } from './glass-optics.js';
import { destinations, parentPage, navigationLinks } from './views.js';
const drawer = document.querySelector('#navigation');
const phoneNav = document.querySelector('.phone-tabs'),
  lens = phoneNav.querySelector('.tab-lens');
const phoneWidth = matchMedia('(max-width:720px)');
function updateKeyboard() {
  const keyboard = window.visualViewport && window.innerHeight - window.visualViewport.height > 140;
  document.documentElement.toggleAttribute('data-keyboard', Boolean(keyboard));
}
window.visualViewport?.addEventListener('resize', updateKeyboard);
installDockOptics(phoneNav);
let lensTravel, lensLight;
function updatePhoneNav(destination) {
  destination = parentPage(destination);
  if (phoneNav.hidden) {
    phoneNav.style.setProperty('--tab-count', destinations.length);
    lens.after(document.createRange().createContextualFragment(navigationLinks(destination)));
    phoneNav.hidden = false;
  }
  const index = destinations.indexOf(destination);
  const previous = phoneNav.dataset.page;
  if (previous === destination) return;
  const track = lens.parentElement;
  const start = lens.getBoundingClientRect();
  lensTravel?.cancel();
  lensLight?.cancel();
  phoneNav.dataset.page = destination;
  for (const link of phoneNav.querySelectorAll('a')) {
    if (link.hash === '#' + destination) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  lens.style.transform = 'translateX(' + index * 100 + '%)';
  if (!previous || !phoneWidth.matches || !motion()) return;
  const end = lens.getBoundingClientRect();
  if (!end.width) return;
  // Sample the visible lens so a second tap can redirect it mid-flight.
  const origin = start.left - track.getBoundingClientRect().left;
  const target = end.left - track.getBoundingClientRect().left;
  const distance = target - origin;
  const stretch = Math.min(0.48, (Math.abs(distance) / end.width) * 0.2);
  const frame = (left, scale, height, offset) => ({
    transform: 'translateX(' + left + 'px) scale(' + scale + ',' + height + ')',
    offset,
    easing: 'cubic-bezier(.25,.7,.36,1)',
  });
  const middle = origin + distance * 0.57 - (end.width * stretch) / 2;
  const duration = 260 + Math.min(55, Math.abs(distance) * 0.2);
  const direction = Math.sign(distance);
  const recoil = Math.min(end.width * 0.055, Math.abs(distance) * 0.035);
  lensTravel = lens.animate(
    [
      frame(origin, start.width / end.width, start.height / end.height, 0),
      frame(middle, 1 + stretch, 0.9, 0.4),
      frame(target + direction * recoil, 0.965, 1.035, 0.79),
      frame(target, 1, 1, 1),
    ],
    { duration },
  );
  lensLight = lens.firstElementChild.animate(
    [
      { opacity: 0, transform: 'translateX(' + -20 * direction + '%)' },
      { opacity: 0.8, offset: 0.38 },
      { opacity: 0, transform: 'translateX(' + 20 * direction + '%)' },
    ],
    { duration },
  );
}
let drawerTimer;
const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
function slideSelection(nav, from, to) {
  from = parentPage(from);
  to = parentPage(to);
  const prior = nav.querySelector('a[href="#' + from + '"]'),
    selected = nav.querySelector('a[href="#' + to + '"]');
  if (!prior || !selected || from === to) return;
  prior.removeAttribute('aria-current');
  selected.setAttribute('aria-current', 'page');
  if (!motion()) return;
  const a = prior.getBoundingClientRect(),
    b = selected.getBoundingClientRect();
  selected.style.setProperty('--slide-x', a.left - b.left + 'px');
  selected.style.setProperty('--slide-y', a.top - b.top + 'px');
  selected.classList.remove('sliding');
  void selected.offsetWidth;
  selected.classList.add('sliding');
}
drawer.addEventListener('click', (ev) => {
  clearTimeout(drawerTimer);
  const link = ev.target.closest('nav a');
  if (link) {
    const prior = drawer.querySelector('[aria-current]')?.hash.slice(1);
    slideSelection(drawer, prior, link.hash.slice(1));
    drawerTimer = setTimeout(
      () => {
        if (drawer.open) drawer.close();
      },
      motion() && prior !== link.hash.slice(1) ? 240 : 0,
    );
  } else if (ev.target === drawer || ev.target.closest('button')) drawer.close();
});
const desktopNav = matchMedia('(min-width:64em)');
drawer.addEventListener('close', () => {
  clearTimeout(drawerTimer);
  const selector = desktopNav.matches
    ? '.desktop-nav a[aria-current]'
    : phoneWidth.matches
      ? '.phone-tabs a[aria-current]'
      : '.menu-button';
  document.querySelector(selector)?.focus({ preventScroll: true });
});
desktopNav.addEventListener('change', () => {
  if (desktopNav.matches && drawer.open) drawer.close();
});
phoneWidth.addEventListener('change', () => {
  lensTravel?.cancel();
  lensLight?.cancel();
  if (phoneWidth.matches && drawer.open) drawer.close();
});

export { drawer, motion, updatePhoneNav, desktopNav, slideSelection };
