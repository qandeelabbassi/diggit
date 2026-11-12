// Diggit capture hook for x.com (classic script, registered with world MAIN at document_start, only for
// the duration of a sync; see src/sync/capture-session.ts). It OBSERVES the page's own Bookmarks list
// responses and keeps them in a buffer that the extension drains. It never starts a request of its own,
// never changes a request's arguments and never changes a response body. It adds no DOM nodes, sends no
// messages and leaves no enumerable global: the only trace is one non-enumerable window property.
(function () {
  var KEY = Symbol.for('diggit.capture');
  if (window[KEY]) return;

  var buffer = [];
  var seq = 0;
  Object.defineProperty(window, KEY, { value: buffer, enumerable: false });

  var WANTED = /\/graphql\/[^/]+\/Bookmarks(\?|$)/;

  function wanted(url) {
    try {
      return WANTED.test(String(url));
    } catch {
      return false;
    }
  }

  function resetOf(value) {
    var n = Number(value);
    return value !== null && value !== undefined && value !== '' && isFinite(n) ? n : undefined;
  }

  function record(url, status, text, rateReset) {
    try {
      if (typeof text !== 'string' || !wanted(url)) return;
      var entry = { seq: ++seq, url: String(url), status: Number(status) || 0, text: text };
      var reset = resetOf(rateReset);
      if (reset !== undefined) entry.rateReset = reset;
      buffer.push(entry);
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
              if (text !== null) record(target, this.status, text, this.getResponseHeader('x-rate-limit-reset'));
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
              var reset = response.headers ? response.headers.get('x-rate-limit-reset') : null;
              response
                .clone()
                .text()
                .then(
                  function (text) {
                    record(target, response.status, text, reset);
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
