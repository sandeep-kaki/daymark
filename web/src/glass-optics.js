// A capsule's straight sides and round ends share the same seven-pixel curved rim.
// Only the backdrop is displaced. Text and icons remain on the front surface.
function displacement(width, height) {
  const radius = Math.min(width, height) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const pixels = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cx = Math.max(radius, Math.min(width - radius, x + 0.5));
      const dx = x + 0.5 - cx,
        dy = y + 0.5 - height / 2;
      const distance = Math.hypot(dx, dy);
      const depth = radius - distance;
      const strength = depth >= 0 && depth < 7 ? (1 - depth / 7) ** 2 : 0;
      const i = 4 * (y * width + x);
      pixels.data[i] = 128 - (125 * strength * dx) / (distance || 1);
      pixels.data[i + 1] = 128 - (125 * strength * dy) / (distance || 1);
      pixels.data[i + 2] = 128;
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL();
}

export function installDockOptics(dock) {
  // SVG backdrop filters are rendered by Blink. Other engines use the CSS material.
  if (!/Chrome\/\d+/.test(navigator.userAgent) || !window.ResizeObserver) return;
  const material = matchMedia(
    '(max-width:720px) and (prefers-reduced-transparency:no-preference) and (prefers-contrast:no-preference) and (forced-colors:none)',
  );
  const parts = [dock.querySelector('.phone-track'), dock.querySelector('.dock-mic')];
  const svg = document.getElementById('dock-optics');
  const resize = new ResizeObserver((entries) => {
    if (!material.matches) return;
    for (const { target } of entries) {
      const width = target.offsetWidth,
        height = target.offsetHeight;
      if (!width || !height) continue;
      const key = width + 'x' + height;
      if (target.dataset.opticsSize === key) continue;
      const map = displacement(width, height);
      if (!map) continue;
      const filter = svg.querySelectorAll('filter')[parts.indexOf(target)];
      filter.querySelector('feImage').setAttribute('href', map);
      target.style.setProperty('--refraction', 'url("#' + filter.id + '")');
      target.dataset.opticsSize = key;
    }
  });
  function observe() {
    resize.disconnect();
    if (material.matches) parts.forEach((part) => resize.observe(part));
  }
  material.addEventListener('change', observe);
  observe();
}
