const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = join(__dirname, '..');
const script = readFileSync(join(root, 'assets/pwa-install.js'), 'utf8');

function boot({
  standaloneMedia = false,
  ios = false,
  userAgent,
  maxTouchPoints = 0,
  navStandalone = false
} = {}) {
  const windowListeners = {};
  const documentListeners = {};
  const tracked = [];
  const registeredSw = [];
  const installBtn = {
    hidden: false,
    dataset: { placement: 'search' },
    focused: false,
    attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, v); },
    removeAttribute(k) { this.attrs.delete(k); },
    focus() { this.focused = true; },
    closest: selector => selector === '[data-pwa-install]' ? installBtn : null
  };
  const installWrap = {
    hidden: false,
    attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, v); },
    removeAttribute(k) { this.attrs.delete(k); }
  };

  let createdModalEl = null;
  let createdBackdropEl = null;
  const closeBtn = { focused: false, focus() { this.focused = true; }, closest: s => s === '[data-pwa-close]' ? closeBtn : null };
  const titleEl = { textContent: '' };
  const leadEl = { textContent: '' };
  const stepsEl = { innerHTML: '' };
  const toastEl = { textContent: '', classes: new Set(), classList: { add: c => toastEl.classes.add(c), remove: c => toastEl.classes.delete(c) } };

  const ua = userAgent || (ios
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
    : 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36');

  const window = {
    navigator: {
      userAgent: ua,
      maxTouchPoints,
      standalone: navStandalone,
      serviceWorker: {
        register: async path => { registeredSw.push(path); }
      }
    },
    matchMedia: q => ({ matches: standaloneMedia && q.includes('standalone') }),
    AirportGuideAnalytics: {
      track: (name, params) => { tracked.push({ name, params }); return true; }
    },
    addEventListener: (type, fn) => { (windowListeners[type] ||= []).push(fn); }
  };

  const document = {
    readyState: 'complete',
    referrer: '',
    activeElement: installBtn,
    body: {
      appendChild: el => { createdBackdropEl = el; }
    },
    getElementById: id => id === 'toast' ? toastEl : null,
    querySelectorAll: selector => {
      if (selector.includes('[data-pwa-install]')) return [installBtn, installWrap];
      return [];
    },
    createElement: () => {
      const backdropListeners = {};
      createdModalEl = {
        querySelector: selector => {
          if (selector === '#ag-pwa-title') return titleEl;
          if (selector === '[data-pwa-lead]') return leadEl;
          if (selector === '[data-pwa-steps]') return stepsEl;
          if (selector === '.ag-pwa-close') return closeBtn;
          return null;
        }
      };
      const el = {
        hidden: true,
        className: '',
        innerHTML: '',
        addEventListener: (type, fn) => { (backdropListeners[type] ||= []).push(fn); },
        clickTarget: target => { (backdropListeners.click || []).forEach(fn => fn({ target })); },
        querySelector: selector => selector === '.ag-pwa-modal' ? createdModalEl : null
      };
      return el;
    },
    addEventListener: (type, fn) => { (documentListeners[type] ||= []).push(fn); }
  };

  runInNewContext(script, { window, document, setTimeout, Promise });
  return {
    api: window.AirportGuidePWA,
    installBtn,
    installWrap,
    tracked,
    registeredSw,
    toastEl,
    titleEl,
    leadEl,
    stepsEl,
    closeBtn,
    backdrop: () => createdBackdropEl,
    emitWindow: (type, event = {}) => (windowListeners[type] || []).forEach(fn => fn(event)),
    emitDoc: (type, event = {}) => (documentListeners[type] || []).forEach(fn => fn(event))
  };
}

test('standalone PWA mode immediately hides Save to Home Screen controls', () => {
  const viaMedia = boot({ standaloneMedia: true });
  assert.equal(viaMedia.api.isStandalone(), true);
  assert.equal(viaMedia.installBtn.hidden, true);
  assert.equal(viaMedia.installWrap.hidden, true);

  const viaIosStandalone = boot({ ios: true, navStandalone: true });
  assert.equal(viaIosStandalone.api.isStandalone(), true);
  assert.equal(viaIosStandalone.installBtn.hidden, true);
});

test('native Chrome/Android install flow captures beforeinstallprompt, prompts once, and hides controls on accept', async () => {
  const ctx = boot();
  assert.equal(ctx.api.isIos(), false);
  assert.equal(ctx.api.canNativePrompt(), false);

  let prevented = false;
  let prompted = 0;
  ctx.emitWindow('beforeinstallprompt', {
    preventDefault() { prevented = true; },
    prompt: async () => { prompted++; },
    userChoice: Promise.resolve({ outcome: 'accepted' })
  });
  assert.equal(prevented, true);
  assert.equal(ctx.api.canNativePrompt(), true);

  const result = await ctx.api.triggerInstall('search', ctx.installBtn);
  assert.equal(prompted, 1);
  assert.equal(result.outcome, 'accepted');
  assert.equal(ctx.installBtn.hidden, true);
  assert.equal(ctx.installWrap.hidden, true);
  assert.equal(ctx.tracked[0].name, 'pwa_install_click');
  assert.equal(ctx.tracked[0].params.method, 'native');
  assert.equal(ctx.tracked[0].params.placement, 'search');
  assert.equal(ctx.tracked[1].name, 'pwa_installed');

  ctx.emitWindow('load');
  assert.equal(ctx.registeredSw[0], '/sw.js');
});

test('iOS Safari click opens accessible Share to Add to Home Screen modal and Escape restores focus', async () => {
  const ctx = boot({ ios: true });
  assert.equal(ctx.api.isIos(), true);

  const result = await ctx.api.triggerInstall('footer', ctx.installBtn);
  assert.equal(result.outcome, 'guide');
  assert.equal(result.platform, 'ios');
  assert.equal(ctx.backdrop().hidden, false);
  assert.match(ctx.titleEl.textContent, /iPhone or iPad/);
  assert.match(ctx.stepsEl.innerHTML, /Add to Home Screen/);
  assert.equal(ctx.closeBtn.focused, true);
  assert.equal(ctx.tracked[0].params.method, 'ios_guide');

  ctx.emitDoc('keydown', { key: 'Escape' });
  assert.equal(ctx.backdrop().hidden, true);
  assert.equal(ctx.installBtn.focused, true);
});

test('non-iOS browser without beforeinstallprompt falls back to browser menu guide', async () => {
  const ctx = boot();
  const result = await ctx.api.triggerInstall('search', ctx.installBtn);
  assert.equal(result.outcome, 'guide');
  assert.equal(result.platform, 'browser');
  assert.equal(ctx.backdrop().hidden, false);
  assert.match(ctx.stepsEl.innerHTML, /Install app/);
  assert.equal(ctx.tracked[0].params.method, 'browser_guide');
});

test('manifest.json references valid existing 192x192 and 512x512 PNG icons', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length >= 2);

  for (const [path, expectedW, expectedH] of [
    ['images/icon-192.png', 192, 192],
    ['images/icon-512.png', 512, 512]
  ]) {
    const buf = readFileSync(join(root, path));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${path} PNG signature`);
    assert.equal(buf.readUInt32BE(16), expectedW, `${path} width`);
    assert.equal(buf.readUInt32BE(20), expectedH, `${path} height`);
  }
});

test('front page, guides hub, and all 16 arrival guides load pwa-install.js, manifest.json, and Save to Home Screen button', () => {
  for (const path of [
    'index.html',
    'guides/index.html',
    'guides/dubai/index.html',
    'guides/jfk/index.html',
    'guides/bangkok/index.html',
    'guides/tokyo/index.html',
    'guides/istanbul/index.html',
    'guides/cancun/index.html',
    'guides/marrakech/index.html',
    'guides/antalya/index.html',
    'guides/bali/index.html',
    'guides/phuket/index.html',
    'guides/lax/index.html',
    'guides/hurghada/index.html',
    'guides/punta-cana/index.html',
    'guides/sharm-el-sheikh/index.html',
    'guides/tenerife/index.html',
    'guides/malaga/index.html'
  ]) {
    const html = readFileSync(join(root, path), 'utf8');
    assert.match(html, /rel="manifest"\s+href="\/manifest\.json"/, path);
    assert.match(html, /src="\/assets\/pwa-install\.js\?v=20261213-wave4"/, path);
    assert.match(html, /data-pwa-install/, path);
  }
});
