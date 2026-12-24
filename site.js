/* Public Formspree IDs are not secrets. Credentials never belong in this file. */
(function () {
    'use strict';

    function formEndpoint(formId) {
        return typeof formId === 'string' && /^[a-z0-9]{6,40}$/.test(formId)
            ? 'https://formspree.io/f/' + formId
            : null;
    }

    function selectedGame(search, options) {
        const game = new URLSearchParams(search).get('game');
        return options.includes(game) ? game : null;
    }

    function submissionAccepted(response, payload) {
        if (!response || response.ok !== true || response.redirected ||
            !/^application\/json(?:\s*;|$)/i.test(response.headers?.get?.('Content-Type') || '') ||
            !payload || typeof payload !== 'object' || Array.isArray(payload) ||
            'errors' in payload || 'error' in payload || payload.ok === false || payload.success === false ||
            typeof payload.next !== 'string' || payload.next.trim() !== payload.next) return false;
        try {
            const next = new URL(payload.next, 'https://formspree.io/');
            return next.origin === 'https://formspree.io' && /^\/thanks\/?$/.test(next.pathname) &&
                !next.username && !next.password;
        } catch (_) {
            return false;
        }
    }

    // Used by the dependency-free technical checks; not loaded from a CDN.
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { formEndpoint, selectedGame, submissionAccepted };
    }
    if (typeof document === 'undefined') return;

    const year = document.getElementById('year');
    if (year) year.textContent = String(new Date().getFullYear());

    // The language menu is a plain <details>; this only closes it on Escape or a click elsewhere.
    const langMenu = document.getElementById('lang-menu');
    if (langMenu) {
        document.addEventListener('click', event => { if (!langMenu.contains(event.target)) langMenu.open = false; });
        langMenu.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !langMenu.open) return;
            langMenu.open = false;
            langMenu.querySelector('summary').focus();
        });
    }

    // Catalogue filter: every game stays in the HTML, so the page works (and is indexed) without it.
    const filters = document.getElementById('game-filters');
    const grid = document.getElementById('catalog-grid');
    if (filters && grid) {
        const buttons = Array.from(filters.querySelectorAll('button[data-filter]'));
        const tiles = Array.from(grid.querySelectorAll('[data-platforms]'));
        const empty = document.getElementById('catalog-empty');
        const applyFilter = function (platform) {
            let shown = 0;
            tiles.forEach(function (tile) {
                const match = platform === 'all' || tile.dataset.platforms.split(' ').includes(platform);
                tile.hidden = !match;
                if (match) shown++;
            });
            grid.classList.toggle('is-filtered', platform !== 'all');
            buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === platform)));
            if (empty) empty.hidden = shown > 0;
        };
        filters.hidden = false;
        buttons.forEach(button => button.addEventListener('click', () => applyFilter(button.dataset.filter)));
    }

    // Gameplay clips: quiet loops without the player bar that play only while on screen; a click, Enter or Space pauses one.
    // Without the script, with reduced motion or when the browser refuses to autoplay they stay plain videos with controls.
    const clips = document.getElementById('clips');
    if (clips && 'IntersectionObserver' in window
            && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        const observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                const video = entry.target;
                if (entry.isIntersecting) {
                    video.dataset.onScreen = '1';
                    if (video.dataset.held !== '1') {
                        const started = video.play();
                        if (started && started.catch) started.catch(function (error) { if (error.name === 'NotAllowedError') video.controls = true; });
                    }
                } else {
                    video.dataset.onScreen = '';
                    video.pause();
                }
            });
        }, { threshold: 0.4 });
        Array.from(clips.querySelectorAll('video')).forEach(function (video) {
            video.muted = true;
            video.controls = false;
            video.tabIndex = 0;
            const toggle = function (event) {
                if (video.controls || (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                if (video.paused) video.play().catch(function () {}); else video.pause();
            };
            video.addEventListener('click', toggle);
            video.addEventListener('keydown', toggle);
            // A pause the visitor makes is kept: the clip does not restart when it scrolls back into view.
            video.addEventListener('pause', function () { if (video.dataset.onScreen === '1') video.dataset.held = '1'; });
            video.addEventListener('play', function () { video.dataset.held = ''; });
            observer.observe(video);
        });
    }

    const form = document.getElementById('contact-form');
    if (!form) return;

    const fields = document.getElementById('contact-fields');
    const button = document.getElementById('contact-submit');
    const status = document.getElementById('form-status');
    const gameSelect = document.getElementById('game');
    const captcha = document.getElementById('contact-captcha');
    const endpoint = formEndpoint(form.dataset.formspreeId);
    const text = form.dataset; // data-msg-*: the page's own language
    const sendLabel = button.textContent;
    const sitekey = captcha?.dataset.sitekey;
    const configured = endpoint && typeof sitekey === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(sitekey);
    let captchaReady = false;
    let submitting = false;
    let captchaFailed = false;
    let controller = null;
    let loadTimeout = null;

    const game = selectedGame(window.location.search,
        Array.from(gameSelect.options, option => option.value));
    if (game) gameSelect.value = game;

    function showStatus(message, state, focus = false) {
        status.textContent = message;
        status.dataset.state = state;
        if (focus && typeof status.focus === 'function') status.focus();
    }

    function withAbort(promise, signal) {
        return new Promise(function (resolve, reject) {
            const abort = () => reject(new Error('Request interrupted'));
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
            Promise.resolve(promise).then(function (value) {
                signal.removeEventListener('abort', abort);
                resolve(value);
            }, function (error) {
                signal.removeEventListener('abort', abort);
                reject(error);
            });
        });
    }

    form.addEventListener('submit', async function (event) {
        // Always stay on this page. Only the provider's final JSON acceptance is success.
        event.preventDefault();
        if (!configured || form.action !== endpoint || submitting || button.disabled || !captchaReady) return;
        if (typeof form.reportValidity === 'function' && !form.reportValidity()) return;

        // Collect before disabling the fieldset: disabled fields are omitted from FormData.
        const data = new FormData(form);
        submitting = true;
        fields.disabled = true;
        button.disabled = true;
        button.textContent = text.msgChecking;
        form.setAttribute('aria-busy', 'true');
        showStatus(text.msgCheckingstatus, 'pending');
        controller = new AbortController();
        const request = controller;
        const timeout = window.setTimeout(() => request.abort(), 25000);
        let posted = false;
        try {
            // v3 tokens expire and are single-use: obtain one only for this submission.
            const token = await withAbort(window.grecaptcha.execute(sitekey, { action: 'submit' }), request.signal);
            if (request.signal.aborted || typeof token !== 'string' || !token.trim()) throw new Error('Spam check failed');
            data.set('g-recaptcha-response', token);
            button.textContent = text.msgSending;
            showStatus(text.msgSendingstatus, 'pending');
            posted = true;
            const response = await withAbort(window.fetch(endpoint, {
                method: 'POST',
                mode: 'cors',
                body: data,
                headers: { Accept: 'application/json' },
                credentials: 'omit',
                redirect: 'error',
                signal: request.signal
            }), request.signal);
            const payload = await withAbort(response.json(), request.signal);
            if (request.signal.aborted) throw new Error('Request interrupted');
            if (submissionAccepted(response, payload)) {
                form.reset();
                if (game) gameSelect.value = game;
                showStatus(text.msgSuccess, 'success', true);
            } else if (!response.ok || payload?.error || Array.isArray(payload?.errors)) {
                const messages = Array.isArray(payload?.errors)
                    ? payload.errors.filter(error => typeof error?.message === 'string').slice(0, 3).map(error => error.message)
                    : typeof payload?.error === 'string' ? [payload.error] : [];
                const detail = messages.join(' ').slice(0, 500);
                showStatus(detail
                    ? text.msgRejected.replace('{detail}', () => detail)
                    : text.msgRefused, 'error', true);
            } else {
                showStatus(text.msgUnconfirmed, 'error', true);
            }
        } catch (_) {
            showStatus(posted
                ? text.msgInterrupted
                : text.msgCheckfailed, 'error', true);
        } finally {
            window.clearTimeout(timeout);
            controller = null;
            submitting = false;
            fields.disabled = false;
            button.disabled = !captchaReady || captchaFailed;
            button.textContent = sendLabel;
            form.removeAttribute('aria-busy');
        }
    });

    if (!configured) return; // Missing configuration never enables submission.

    form.action = endpoint;
    fields.disabled = false;
    showStatus(text.msgLoading, 'info');

    function captchaError() {
        captchaFailed = true;
        captchaReady = false;
        window.clearTimeout(loadTimeout);
        if (!submitting) {
            button.disabled = true;
            showStatus(text.msgLoadfailed, 'error');
        }
    }

    window.onContactCaptchaReady = function () {
        if (captchaReady || captchaFailed) return;
        try {
            window.grecaptcha.ready(function () {
                if (captchaFailed) return;
                if (typeof window.grecaptcha.execute !== 'function') { captchaError(); return; }
                window.clearTimeout(loadTimeout);
                captchaReady = true;
                button.disabled = submitting;
                if (!submitting) showStatus(text.msgReady, 'info');
            });
        } catch (_) { captchaError(); }
    };

    // Define the callback before loading Google's API to avoid script-loading races.
    const script = document.createElement('script');
    // Formspree verifies v3 with the matching legacy secret configured in its dashboard.
    script.src = 'https://www.google.com/recaptcha/api.js?onload=onContactCaptchaReady&render=' + encodeURIComponent(sitekey);
    script.async = true;
    script.defer = true;
    script.addEventListener('error', captchaError);
    loadTimeout = window.setTimeout(captchaError, 15000);
    document.head.appendChild(script);

    window.addEventListener('pageshow', function () {
        // History restoration is not evidence of delivery; never clear or invent success here.
        if (!submitting) {
            fields.disabled = false;
            button.disabled = !captchaReady || captchaFailed;
            button.textContent = sendLabel;
            form.removeAttribute('aria-busy');
        }
    });
    window.addEventListener('pagehide', function () {
        if (controller) controller.abort();
    });
}());
