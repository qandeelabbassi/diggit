// Injected into the current tab by the open-palette command (src/palette/command.ts, scripting.executeScript with this
// file). A classic script whose last expression is its result: 'opened', 'closed' or 'unsupported'.
//
// It draws one extension-origin iframe and nothing else. The page never gets a channel to the palette: no window
// message API, no listener on the page, no network, and it reads nothing from the page except document.contentType,
// location.protocol and the focused element (so focus can go back there when the palette closes).
(function () {
  var G = globalThis;

  // Toggle (D-08): a second press while the palette is open removes it and gives the page its focus back.
  if (G.__diggitPalette && G.__diggitPalette.host.isConnected) {
    G.__diggitPalette.close();
    return 'closed';
  }

  // D-09: PDFs, plain text, SVG and other non-HTML documents take the no-overlay path. The protocol check matches
  // the web_accessible_resources matches, so the frame can always load wherever this script draws it.
  if (document.contentType !== 'text/html') return 'unsupported';
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return 'unsupported';

  var previous = document.activeElement;

  // The frame covers the viewport and every declaration is !important so a hostile stylesheet cannot move, hide or
  // shrink it. all:initial first also cancels inherited rules such as a host `body { pointer-events: none }`.
  // color-scheme is `light dark` on purpose (G-6-7): Chromium makes the embedded document's prefers-color-scheme follow
  // its owner element's scheme, so a light-only element hid the real browser preference from the frame and System
  // always resolved to light. With `light dark` the frame sees the real preference. The frame root carries the same
  // `light dark` (public/theme-init-palette.js), so both used schemes always match and the frame canvas stays
  // transparent (the D-04 scrim over the visible host page); a mismatch would paint an opaque slab.
  var HOST_FRAME_STYLE =
    'all:initial !important;position:fixed !important;inset:0 !important;width:100vw !important;' +
    'height:100vh !important;border:0 !important;margin:0 !important;padding:0 !important;' +
    'color-scheme:light dark !important;background:transparent !important;z-index:2147483647 !important;';

  var frame = document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
  frame.src = chrome.runtime.getURL('palette.html'); // a dynamic URL, because use_dynamic_url is set
  frame.title = 'Diggit search';
  frame.style.cssText = HOST_FRAME_STYLE;
  // The top layer is what draws above a fullscreen element; no z-index can (RESEARCH Pitfall 1). A manual popover is
  // not light-dismissed by clicks or Esc in the page, so only the palette decides when it goes.
  frame.setAttribute('popover', 'manual');

  // A host native modal dialog makes everything outside it inert, so the frame goes inside the top-most open one
  // (D-11, Pitfall 3); otherwise it is a child of <html>, which touches neither the body nor its classes and styles.
  var parent = document.documentElement;
  try {
    var modals = document.querySelectorAll('dialog:modal');
    if (modals.length > 0) parent = modals[modals.length - 1];
  } catch {
    // :modal is not understood: keep the document element.
  }
  parent.appendChild(frame);
  try {
    frame.showPopover();
  } catch {
    // Without the top layer the frame stays a fixed iframe, which is still the palette.
  }
  // No focus call on the frame from here: it wipes the input focus the frame sets for itself on mount.

  function close() {
    frame.remove();
    try {
      if (previous && previous.focus) previous.focus({ preventScroll: true });
    } catch {
      // The element is gone or cannot take focus: the page keeps whatever focus it has.
    }
  }

  G.__diggitPalette = { host: frame, close: close };

  // Once per document: the service worker asks this script to close the frame when the user presses Esc or Enter in it
  // (the frame cannot remove its own host element across origins). Keep the message in step with
  // PALETTE_CLOSE_MESSAGE in src/palette/command.ts.
  if (!G.__diggitPaletteListening) {
    G.__diggitPaletteListening = true;
    chrome.runtime.onMessage.addListener(function (message) {
      if (message && message.diggitPalette === 'close' && G.__diggitPalette) G.__diggitPalette.close();
    });
  }

  return 'opened';
})();
