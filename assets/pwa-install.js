/* Progressive Web App install button & iOS/browser Home Screen helper. */
(function () {
    'use strict';

    let deferredPrompt = null;
    let installed = false;
    let backdrop = null;
    let modal = null;
    let previousFocus = null;

    function isStandalone() {
        try {
            if (window.navigator && window.navigator.standalone === true) return true;
            if (typeof window.matchMedia === 'function') {
                if (window.matchMedia('(display-mode: standalone)').matches) return true;
                if (window.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
            }
            if (document.referrer && document.referrer.startsWith('android-app://')) return true;
        } catch (_) {}
        return false;
    }

    function isIos() {
        const ua = (window.navigator && window.navigator.userAgent) || '';
        if (/iphone|ipad|ipod/i.test(ua)) return true;
        return /macintosh/i.test(ua) && ((window.navigator && window.navigator.maxTouchPoints) || 0) > 1;
    }

    function canNativePrompt() {
        return Boolean(deferredPrompt);
    }

    function track(eventName, params) {
        try {
            const analytics = window.AirportGuideAnalytics;
            if (analytics && typeof analytics.track === 'function') {
                analytics.track(eventName, params);
            }
        } catch (_) {}
    }

    function showInstallToast(message) {
        try {
            const toast = document.getElementById('toast');
            if (!toast || !toast.classList) return;
            toast.textContent = message;
            toast.classList.add('toast-visible');
            setTimeout(() => toast.classList.remove('toast-visible'), 2600);
        } catch (_) {}
    }

    function syncButtons() {
        const hide = installed || isStandalone();
        try {
            document.querySelectorAll('[data-pwa-install], [data-pwa-install-wrap]').forEach(el => {
                el.hidden = hide;
                if (typeof el.setAttribute === 'function') {
                    if (hide) el.setAttribute('aria-hidden', 'true');
                    else if (typeof el.removeAttribute === 'function') el.removeAttribute('aria-hidden');
                }
            });
        } catch (_) {}
    }

    function ensureModal() {
        if (backdrop && modal) return;
        backdrop = document.createElement('div');
        backdrop.className = 'ag-pwa-backdrop';
        backdrop.hidden = true;
        backdrop.innerHTML =
            '<div class="ag-pwa-modal" role="dialog" aria-modal="true" aria-labelledby="ag-pwa-title" tabindex="-1">' +
                '<div class="ag-pwa-head">' +
                    '<h2 id="ag-pwa-title">Save to Home Screen</h2>' +
                    '<button type="button" class="ag-pwa-x" data-pwa-close aria-label="Close instructions">&times;</button>' +
                '</div>' +
                '<p class="ag-pwa-lead" data-pwa-lead></p>' +
                '<ol class="ag-pwa-steps" data-pwa-steps></ol>' +
                '<button type="button" class="ag-pwa-close" data-pwa-close>Got it</button>' +
            '</div>';
        modal = backdrop.querySelector('.ag-pwa-modal');
        backdrop.addEventListener('click', event => {
            if (event.target === backdrop || (event.target.closest && event.target.closest('[data-pwa-close]'))) {
                closeGuide(true);
            }
        });
        if (document.body && typeof document.body.appendChild === 'function') {
            document.body.appendChild(backdrop);
        }
    }

    function openGuide(mode, triggerEl) {
        ensureModal();
        previousFocus = triggerEl || document.activeElement || null;
        const titleEl = modal.querySelector('#ag-pwa-title');
        const leadEl = modal.querySelector('[data-pwa-lead]');
        const stepsEl = modal.querySelector('[data-pwa-steps]');

        if (mode === 'ios') {
            titleEl.textContent = 'Save Airport Guide on iPhone or iPad';
            leadEl.textContent = 'Keep live flight status and your arrival guides 1 tap away on your Home Screen (guides stay available offline).';
            stepsEl.innerHTML =
                '<li><span class="ag-pwa-num">1</span><span>Tap the <strong>Share</strong> button <span class="ag-pwa-badge" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></span> in Safari’s toolbar.</span></li>' +
                '<li><span class="ag-pwa-num">2</span><span>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</span></li>';
        } else {
            titleEl.textContent = 'Save Airport Guide to Home Screen';
            leadEl.textContent = 'Open Airport Guide like an app with offline access to all 12 airport arrival guides.';
            stepsEl.innerHTML =
                '<li><span class="ag-pwa-num">1</span><span>Open your browser menu (<strong>&#8942;</strong> or <strong>&#8943;</strong>) in the address bar or toolbar.</span></li>' +
                '<li><span class="ag-pwa-num">2</span><span>Select <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</span></li>';
        }

        backdrop.hidden = false;
        const closeBtn = modal.querySelector('.ag-pwa-close');
        if (closeBtn && typeof closeBtn.focus === 'function') closeBtn.focus();
    }

    function closeGuide(restoreFocus = true) {
        if (!backdrop || backdrop.hidden) return;
        backdrop.hidden = true;
        if (restoreFocus && previousFocus && typeof previousFocus.focus === 'function') {
            previousFocus.focus();
        }
        previousFocus = null;
    }

    async function triggerInstall(placement = 'page', triggerEl) {
        if (isStandalone() || installed) {
            syncButtons();
            return { outcome: 'already_installed' };
        }
        if (deferredPrompt) {
            const promptEvent = deferredPrompt;
            deferredPrompt = null;
            track('pwa_install_click', { method: 'native', placement });
            try {
                await promptEvent.prompt();
                const choice = await promptEvent.userChoice;
                if (choice && choice.outcome === 'accepted') {
                    installed = true;
                    syncButtons();
                    track('pwa_installed', { method: 'native', placement });
                    showInstallToast('Airport Guide saved to Home Screen');
                    return { outcome: 'accepted' };
                }
                return { outcome: (choice && choice.outcome) || 'dismissed' };
            } catch (_) {
                openGuide(isIos() ? 'ios' : 'browser', triggerEl);
                return { outcome: 'guide', platform: isIos() ? 'ios' : 'browser' };
            }
        }
        const platform = isIos() ? 'ios' : 'browser';
        track('pwa_install_click', { method: platform === 'ios' ? 'ios_guide' : 'browser_guide', placement });
        openGuide(platform, triggerEl);
        return { outcome: 'guide', platform };
    }

    window.addEventListener('beforeinstallprompt', event => {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        deferredPrompt = event;
        syncButtons();
    });

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        installed = true;
        syncButtons();
        closeGuide(false);
        track('pwa_installed', { method: 'native', placement: 'browser_event' });
        showInstallToast('Airport Guide saved to Home Screen');
    });

    document.addEventListener('click', event => {
        const trigger = event.target && event.target.closest ? event.target.closest('[data-pwa-install]') : null;
        if (!trigger) return;
        const placement = (trigger.dataset && trigger.dataset.placement) || 'page';
        triggerInstall(placement, trigger);
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && backdrop && !backdrop.hidden) {
            closeGuide(true);
        }
    });

    if (typeof window.navigator === 'object' && 'serviceWorker' in window.navigator && window.navigator.serviceWorker && typeof window.navigator.serviceWorker.register === 'function') {
        window.addEventListener('load', () => {
            window.navigator.serviceWorker.register('/sw.js').catch(() => {});
        });
    }

    syncButtons();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', syncButtons);
    }

    window.AirportGuidePWA = Object.freeze({
        isStandalone,
        isIos,
        canNativePrompt,
        triggerInstall,
        openGuide,
        closeGuide
    });
})();
