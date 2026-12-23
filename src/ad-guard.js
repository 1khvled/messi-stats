/**
 * AdGuard: Anti-Popunder & Click-Hijack Shield
 *
 * Runs BEFORE any ad network script on every page (it is the first <script> in
 * <head>), so the wrappers below are installed in time to intercept the way
 * these networks actually hijack a visitor:
 *
 *   1. window.open()            - the classic "open an ad in a new tab"
 *   2. anchor.click()           - synthetic clicks on injected <a> elements
 *   3. iframe top-navigation    - a hidden iframe that grabs window.top on the
 *                                 visitor's next tap (this is what makes a
 *                                 phone redirect the instant you touch anything)
 *   4. beforeunload             - "open an ad when the user leaves the page"
 *   5. location.assign/replace  - direct top-level navigation to an ad URL
 *   6. injected click overlays  - transparent full-screen link hijacks
 *
 * Ad creatives themselves are explicitly ALLOWED to render. Frames belonging to
 * the ad networks are sandboxed WITHOUT allow-top-navigation, which stops them
 * navigating the page while leaving the creative itself fully functional.
 * Google AdSense frames are EXEMPTED from sandboxing so CPC clicks and
 * vignette/anchor ad units work correctly.
 */
(function() {
  'use strict';

  // The guard is installed twice on every page (bundled into app.js via
  // `import "./ad-guard.js"` AND loaded as /js/ad-guard.js). Install once:
  // re-wrapping would stack wrappers, and the non-configurable patches
  // below would throw on the second pass.
  if (window.__adGuardInstalled) return;
  try {
    Object.defineProperty(window, '__adGuardInstalled', { configurable: false, writable: false, value: true });
  } catch (_) {
    window.__adGuardInstalled = true;
  }

  // 1. Hosts we are willing to let open a window or become the top page.
  const ALLOWED_POPUP_HOSTS = [
    'twitter.com',
    'x.com',
    'api.whatsapp.com',
    'wa.me',
    'facebook.com',
    't.me',
    'youtube.com',
    'youtu.be',
    'messistat.com',
    'araplhn.org',
    'localhost',
    // Google AdSense, DoubleClick & Funding Choices - must be allowed so CPC clicks,
    // vignette/anchor ad units, and GDPR consent dialogs can open their landing pages.
    'googleads.g.doubleclick.net',
    'googlesyndication.com',
    'adtrafficquality.google',
    'googleadservices.com',
    'fundingchoicesmessages.google.com',
    'doubleclick.net',
    'google.com'
  ];

  // Known popunder / forced-redirect networks. Used for detection + logging so a
  // new one is obvious instead of silent. Blocking is host-agnostic (everything
  // off-site is blocked above), this list is just evidence.
  const KNOWN_POPUNDER_HOSTS = [
    'highrevenueformat.com',
    'bauval.org',
    'profitableratecpmnetwork.com',
    'adsterra.com',
    'propellerads.com',
    'hilltopads.net',
    'clickadu.com',
    'popads.net',
    'exoclick.com',
    'onclickads.net'
  ];

  function hostOf(url) {
    if (!url) return '';
    try { return new URL(String(url), location.href).hostname.toLowerCase(); }
    catch (_) { return String(url).toLowerCase(); }
  }

  function isAllowedUrl(url) {
    const host = hostOf(url);
    if (!host) return false;
    return ALLOWED_POPUP_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  }

  function describe(url) {
    const host = hostOf(url);
    return KNOWN_POPUNDER_HOSTS.some((h) => host.includes(h))
      ? 'known popunder network'
      : 'off-site';
  }

  // True only for a genuine user gesture, not a synthetic dispatchEvent.
  function fromUserGesture(e) {
    return !!(e && e.isTrusted);
  }

  /* ------------------------------------------ Google AdSense frame detector */
  // Returns true if `el` or any ancestor looks like a Google AdSense/DoubleClick
  // frame or node. When true, the guard skips sandboxing and overlay removal so
  // AdSense CPC clicks, vignettes, and anchor ad units work correctly.
  const ADSENSE_SRC_HOSTS = [
    'googlesyndication.com',
    'doubleclick.net',
    'adtrafficquality.google',
    'fundingchoicesmessages.google.com',
    'googleadservices.com',
    'google.com'
  ];

  function isGoogleAdSenseFrameOrNode(el) {
    try {
      let node = el;
      while (node && node.nodeType === 1) {
        const id = node.id || '';
        // id-based detection (AdSense frames, vignettes, Funding Choices consent)
        if (
          id.startsWith('aswift_') ||
          id.startsWith('google_ads_iframe') ||
          id.startsWith('google_esf') ||
          id.includes('google_vignette') ||
          id.includes('fc-consent-root') ||
          id.includes('fc-dialog')
        ) return true;

        // class / tag based detection
        const cls = typeof node.className === 'string' ? node.className : '';
        if (
          cls.includes('adsbygoogle') ||
          cls.includes('google-auto-placed') ||
          cls.includes('google_vignette') ||
          cls.includes('fc-consent-root') ||
          cls.includes('fc-dialog')
        ) return true;
        if (node.tagName === 'INS' && node.classList && node.classList.contains('adsbygoogle')) return true;
        if (node.hasAttribute && node.hasAttribute('data-ad-client')) return true;

        // iframe src hostname detection
        if (node.tagName === 'IFRAME') {
          const src = node.src || '';
          if (src) {
            try {
              const h = new URL(src).hostname.toLowerCase();
              if (ADSENSE_SRC_HOSTS.some((ah) => h === ah || h.endsWith('.' + ah))) return true;
            } catch (_) {}
          }
        }

        node = node.parentElement;
      }
    } catch (_) {}
    return false;
  }

  /* ---------------------------------------------------------------- 2. window.open */
  // Installed non-configurable: with same-origin ad frames on the page, a
  // hostile creative must not be able to delete/overwrite this wrapper.
  const nativeWindowOpen = window.open;
  function guardedWindowOpen(url, target, features) {
    if (isAllowedUrl(url)) {
      return nativeWindowOpen.call(window, url, target, features);
    }
    // Only a real click on a real link may open a new tab off-site. A popup
    // fired from a timer, scroll or synthetic event never may.
    if (fromUserGesture(window.event)) {
      return nativeWindowOpen.call(window, url, target || '_blank', features);
    }
    console.warn('[AdGuard] blocked window.open ->', hostOf(url), '(' + describe(url) + ')');
    return null;
  }
  try {
    Object.defineProperty(window, 'open', { configurable: false, writable: false, value: guardedWindowOpen });
  } catch (_) {
    try { window.open = guardedWindowOpen; } catch (_) {}
  }

  /* --------------------------------------------- 3. iframe top-navigation hijack */
  // A cross-origin iframe may navigate the top window when it holds user
  // activation - i.e. the visitor's next tap. Re-adding those tags to the ad
  // frames removes that ability without touching the creative.
  const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-popups-to-escape-sandbox';

  function sandboxFrame(frame) {
    if (!frame || frame.tagName !== 'IFRAME') return;
    if (frame.dataset.adGuardSealed === '1') return;
    // Google AdSense / DoubleClick frames must NOT be sandboxed: doing so breaks
    // CPC click-through, vignette ad units, and anchor ad units.
    if (isGoogleAdSenseFrameOrNode(frame)) return;
    const current = frame.getAttribute('sandbox');
    // Never strip a sandbox an author set deliberately.
    if (current && current !== 'allow-scripts allow-same-origin') return;
    frame.setAttribute('sandbox', FRAME_SANDBOX);
    frame.dataset.adGuardSealed = '1';
  }

  // Catch frames built with document.createElement, which is how the ad scripts
  // inject them. Non-configurable for the same reason as window.open above.
  const nativeCreateElement = document.createElement.bind(document);
  function guardedCreateElement(tag, ...rest) {
    const el = nativeCreateElement(tag, ...rest);
    if (typeof tag === 'string' && tag.toLowerCase() === 'iframe') sandboxFrame(el);
    return el;
  }
  try {
    Object.defineProperty(document, 'createElement', { configurable: false, writable: false, value: guardedCreateElement });
  } catch (_) {
    try { document.createElement = guardedCreateElement; } catch (_) {}
  }

  // ...and frames that arrive via innerHTML / insertAdjacentHTML / parsing.
  function sweepFrames(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('iframe').forEach(sandboxFrame);
  }

  /* ------------------------------------------------- 4. exit pop (beforeunload) */
  // Registered in the capture phase so it runs before the ad scripts' own
  // handlers and can stop them. This site never uses beforeunload itself.
  window.addEventListener('beforeunload', function(e) {
    e.stopImmediatePropagation();
    console.warn('[AdGuard] suppressed beforeunload exit-pop');
  }, true);

  /* -------------------------------------- 5. location.assign / replace redirects */
  try {
    const loc = window.location;
    const nativeAssign = loc.assign;
    const nativeReplace = loc.replace;
    Object.defineProperty(loc, 'assign', {
      configurable: false,
      writable: false,
      value: function(url) {
        if (isAllowedUrl(url)) return nativeAssign.call(loc, url);
        console.warn('[AdGuard] blocked location.assign ->', hostOf(url), '(' + describe(url) + ')');
      }
    });
    Object.defineProperty(loc, 'replace', {
      configurable: false,
      writable: false,
      value: function(url) {
        if (isAllowedUrl(url)) return nativeReplace.call(loc, url);
        console.warn('[AdGuard] blocked location.replace ->', hostOf(url), '(' + describe(url) + ')');
      }
    });
  } catch (err) {
    console.warn('[AdGuard] location hardening unavailable:', err && err.message);
  }

  /* ------------------------------------------- 6. synthetic anchor click hijack */
  // Non-configurable: see section 2.
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  function guardedAnchorClick() {
    const href = this.href || '';
    if (href && !isAllowedUrl(href)) {
      const insideAd = this.closest(
        '.ad-native-slot, .ad-native-wrap, .ad-banner-slot, .ad-banner-wrap, [id^="container-"]'
      );
      if (!insideAd && !fromUserGesture(window.event)) {
        console.warn('[AdGuard] blocked synthetic anchor click ->', hostOf(href));
        return;
      }
    }
    return nativeAnchorClick.apply(this, arguments);
  }
  try {
    Object.defineProperty(HTMLAnchorElement.prototype, 'click', { configurable: false, writable: false, value: guardedAnchorClick });
  } catch (_) {
    try { HTMLAnchorElement.prototype.click = guardedAnchorClick; } catch (_) {}
  }

  /* --------------------------------------------- 7. transparent click overlays */
  const OURS = '.page, .rail, .video-modal-backdrop, .ad-banner-wrap, .ad-native-wrap';

  function cleanRogueOverlays() {
    try {
      document.querySelectorAll('body > div, body > a, body > span, body > iframe').forEach((el) => {
        if (el.id === 'video-modal' || el.id === 'bday-embed-modal' || el.id === 'banner') return;
        // Preserve our in-page push toast and all Google AdSense ad units
        // (vignettes, anchor ads) which are legit full-screen / fixed overlays.
        if (el.id === 'ms-inpage-push') return;
        if (isGoogleAdSenseFrameOrNode(el)) return;
        if (el.closest(OURS)) return;
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed' && cs.position !== 'absolute') return;
        const z = parseInt(cs.zIndex, 10) || 0;
        if (z <= 999) return;
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth;
        const vh = window.innerHeight || document.documentElement.clientHeight;
        const coversScreen = r.width >= vw * 0.7 && r.height >= vh * 0.7;
        const invisible =
          cs.opacity === '0' ||
          cs.visibility === 'hidden' ||
          cs.backgroundColor === 'rgba(0, 0, 0, 0)';
        // A big invisible click target sitting on top of the page.
        if (coversScreen && invisible) {
          console.warn('[AdGuard] removed invisible click-hijack overlay:', el);
          el.remove();
        }
      });
    } catch (err) { /* never let the guard throw */ }
  }

  /* --------------------------------------------------------------- wiring */
  function injectAdSense() {
    // Skip on localhost / 127.0.0.1 / Vercel preview URLs.
    const hostname = location.hostname;
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '' || hostname.endsWith('.vercel.app')) return;

    // Skip when owner ad-free mode is active (either URL param or localStorage).
    // ?owner=1 is checked first so the owner NEVER self-triggers AdSense impressions.
    if (location.search.includes('owner=1')) return;
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem('ms_owner_noads') === '1') return;
    } catch (_) {}

    // Skip inside the /ads/ and /embed/ wrapper documents themselves.
    const pn = location.pathname;
    if (pn.startsWith('/ads/') || pn.startsWith('/embed/')) return;

    // Skip if AdSense is already on the page (avoid double-loading).
    if (document.querySelector('script[src*="adsbygoogle.js"]')) return;

    // Inject the AdSense loader into <head>.
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8397501846754760';
    document.head.appendChild(s);

    // Inject Google Ad Blocking Recovery (Funding Choices) tag.
    if (!document.querySelector('script[src*="fundingchoicesmessages.google.com"]')) {
      const fc = document.createElement('script');
      fc.async = true;
      fc.src = 'https://fundingchoicesmessages.google.com/i/pub-8397501846754760?ers=1';
      document.head.appendChild(fc);
      (function signalGooglefcPresent() {
        if (!window.frames['googlefcPresent']) {
          if (document.body) {
            const iframe = document.createElement('iframe');
            iframe.style.cssText = 'width: 0; height: 0; border: none; z-index: -1000; left: -1000px; top: -1000px; display: none;';
            iframe.name = 'googlefcPresent';
            document.body.appendChild(iframe);
          } else {
            setTimeout(signalGooglefcPresent, 0);
          }
        }
      })();
    }
  }

  function init() {
    sweepFrames(document);
    cleanRogueOverlays();

    // Inject Google AdSense loader (safe, guarded against owner mode & dev).
    injectAdSense();

    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver((muts) => {
        let dirty = false;
        for (const m of muts) {
          if (!m.addedNodes.length) continue;
          dirty = true;
          for (const node of m.addedNodes) {
            if (node && node.nodeType === 1) sweepFrames(node);
          }
        }
        if (dirty) cleanRogueOverlays();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });

  window.addEventListener('load', () => {
    sweepFrames(document);
    cleanRogueOverlays();
    setTimeout(() => { sweepFrames(document); cleanRogueOverlays(); }, 1000);
    setTimeout(() => { sweepFrames(document); cleanRogueOverlays(); }, 3000);
  });

  /* --------------------------------- 8. sandboxed ad-frame auto-height */
  // The /ads/ native frames report their content height so the slot fits the
  // creative instead of clipping it. Accepted only from our own frames, as a
  // plain number inside a sane range. Banner frames are fixed-size and skip this.
  window.addEventListener('message', function (e) {
    try {
      const d = e.data;
      if (!d || typeof d.safeAdHeight !== 'number') return;
      if (e.origin !== 'null' && e.origin !== window.location.origin) return;
      const h = Math.round(d.safeAdHeight);
      const frames = document.querySelectorAll('iframe.safe-ad-native, iframe.safe-ad-top');
      // 0 = the wrapper knows its slot is display:none (see the hidden-slot
      // guards). Collapse the whole slot instead of leaving a label + border.
      if (h === 0) {
        for (let i = 0; i < frames.length; i++) {
          if (frames[i].contentWindow === e.source) {
            const slot = slotOf(frames[i]);
            if (slot) slot.classList.add('ad-empty');
          }
        }
        return;
      }
      if (!(h >= 40 && h <= 1400)) return;
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) {
          frames[i].style.height = h + 'px';
        }
      }
    } catch (err) { /* never let the guard throw */ }
  });

  /* --------------------------------- 9. collapse slots that never painted */
  // A banner that got no fill leaves its border and "Advertisement" label on
  // the page, which reads as a broken site (and wastes vertical space on the
  // phones that matter here). The wrappers are same-origin, so look inside:
  // if the document finished loading and holds no element big enough to be a
  // creative, mark the slot .ad-empty and let CSS collapse it. A late fill
  // removes the mark again, and anything we cannot inspect counts as painted -
  // never hide a slot on doubt.
  const BANNER_FRAME_SEL = 'iframe.safe-ad-frame[src^="/ads/hrf-"]';

  function slotOf(frame) {
    try {
      return frame.closest('.ad-banner-wrap') || frame.closest('.ad-banner-slot') || frame.parentElement;
    } catch (_) {
      return frame.parentElement;
    }
  }

  function framePainted(frame, final) {
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return true; }
    if (!doc || !doc.body) return true;
    // Still loading: a creative may be on its way. Only the last pass is
    // allowed to call it empty, because a hung ad request keeps readyState at
    // "loading" forever - exactly the slot that needs collapsing.
    if (doc.readyState !== 'complete' && !final) return true;
    const nodes = doc.body.querySelectorAll('iframe, ins, img, video, canvas, object, embed');
    for (let i = 0; i < nodes.length; i++) {
      const r = nodes[i].getBoundingClientRect();
      if (r.width >= 20 && r.height >= 10) return true;
    }
    // innerText, not textContent: textContent also returns the source of the
    // inline <script> blocks every wrapper carries, which would make an empty
    // slot look painted.
    return (doc.body.innerText || '').trim().length > 0;
  }

  function checkSlot(frame, final) {
    const slot = slotOf(frame);
    if (!slot) return;
    if (framePainted(frame, final)) slot.classList.remove('ad-empty');
    else slot.classList.add('ad-empty');
  }

  function watchSlot(frame) {
    try {
      const doc = frame.contentDocument;
      if (!doc || !doc.body || frame.__adSlotWatched) return;
      frame.__adSlotWatched = true;
      if (typeof MutationObserver !== 'undefined') {
        new MutationObserver(function () { checkSlot(frame, false); }).observe(doc.body, { childList: true, subtree: true });
      }
    } catch (_) { /* cross-origin: nothing to watch */ }
  }

  function collapseEmptySlots(final) {
    const frames = document.querySelectorAll(BANNER_FRAME_SEL);
    for (let i = 0; i < frames.length; i++) {
      watchSlot(frames[i]);
      checkSlot(frames[i], final);
    }
  }

  window.addEventListener('load', function () {
    setTimeout(function () { collapseEmptySlots(false); }, 3000);
    setTimeout(function () { collapseEmptySlots(false); }, 8000);
    setTimeout(function () { collapseEmptySlots(true); }, 12000);
  });
})();
