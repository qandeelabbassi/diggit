// Diggit capture hook for linkedin.com (classic script, registered with world MAIN at document_start, only
// for the duration of a sync; see src/sync/capture-session.ts, script id diggit-capture-linkedin). It
// OBSERVES the page's own data responses and keeps them in a buffer that the extension drains. It never
// starts a request of its own, never changes a request's arguments and never changes a response body. It
// adds no DOM nodes, sends no messages and leaves no enumerable global: the only trace is one
// non-enumerable window property. Only used when the saved-post source is the page's own JSON; the card
// reader needs no patching at all.
(function () {
  var KEY = Symbol.for('diggit.capture');
  if (window[KEY]) return;

  var buffer = [];
  var seq = 0;
  Object.defineProperty(window, KEY, { value: buffer, enumerable: false });

  var WANTED = /\/voyager\/api\//;
  // Private messaging traffic travels through the same voyager API: never buffer any of it.
  var IGNORED = /voyagerMessaging/;

  function wanted(url) {
    try {
      var text = String(url);
      return WANTED.test(text) && !IGNORED.test(text);
    } catch {
      return false;
    }
  }

  function record(url, status, text) {
    try {
      if (typeof text !== 'string' || !wanted(url)) return;
      buffer.push({ seq: ++seq, url: String(url), status: Number(status) || 0, text: text });
    } catch {
      // Only this hook's own bookkeeping can land here; the page is never told.
    }
  }

  // The wrapped functions keep the original name and length so they read like the originals.
  function keepShape(wrapper, original) {
    try {
      Object.defineProperty(wrapper, 'name', { value: original.name, configurable: true });
      Object.defineProperty(wrapper, 'length', { value: original.length, configurable: true });
    } catch {
      // Not fatal: only cosmetic.
    }
  }

  var Xhr = window.XMLHttpRequest;
  if (Xhr && Xhr.prototype && typeof Xhr.prototype.open === 'function') {
    var originalOpen = Xhr.prototype.open;
    var urls = new WeakMap();
    var listening = new WeakSet();
    var wrappedOpen = function open(method, url) {
      try {
        urls.set(this, url);
        if (!listening.has(this)) {
          listening.add(this);
          this.addEventListener('load', function () {
            try {
              var type = this.responseType;
              var text = null;
              if (type === '' || type === 'text') text = this.responseText;
              else if (type === 'json' && this.response !== null) text = JSON.stringify(this.response);
              var target = this.responseURL || urls.get(this);
              if (text !== null) record(target, this.status, text);
            } catch {
              // Reading the response failed; the page's own handling is unaffected.
            }
          });
        }
      } catch {
        // Bookkeeping only.
      }
      return originalOpen.apply(this, arguments);
    };
    keepShape(wrappedOpen, originalOpen);
    Xhr.prototype.open = wrappedOpen;
  }

  var originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    var wrappedFetch = function fetch(input) {
      var result = originalFetch.apply(this, arguments);
      try {
        result.then(
          function (response) {
            try {
              var target = (response && response.url) || (input && input.url) || input;
              if (!wanted(target)) return;
              response
                .clone()
                .text()
                .then(
                  function (text) {
                    record(target, response.status, text);
                  },
                  function () {},
                );
            } catch {
              // Bookkeeping only.
            }
          },
          function () {},
        );
      } catch {
        // Bookkeeping only.
      }
      return result;
    };
    keepShape(wrappedFetch, originalFetch);
    window.fetch = wrappedFetch;
  }
})();
