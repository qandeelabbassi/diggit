import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
    // onnxruntime-web's default build inlines the ORT glue and emits a second 27 MB copy of the .wasm into
    // assets/. This condition selects its external-wasm build: the runtime loads public/ort/*.asyncify.{mjs,wasm}
    // through the wasmPaths set in src/embed/env.ts, so the package carries exactly one copy. The first three are
    // Vite's own defaults (defaultClientConditions), which a custom list replaces.
    resolve: { conditions: ['module', 'browser', 'development|production', 'onnxruntime-web-use-extern-wasm'] },
  }),
  // Function form: the manifest depends on the build mode (CONTEXT Reddit Connection).
  manifest: ({ mode }) => ({
    name: 'Diggit',
    // `storage` holds the persisted theme; `alarms` drives the periodic sync. No cookies or content
    // scripts: the service worker reads Reddit with the user's own session. `scripting` serves the
    // tab-fetch fallback only (a GET run inside an already-open reddit.com tab when the service
    // worker's own request fails with a 403 HTML page, a non-JSON 200 or a network error; 02-06).
    permissions: [
      'unlimitedStorage',
      'offscreen',
      'storage',
      'alarms',
      'scripting',
      // The open-palette shortcut grants access to the current tab for that one press only, which is what lets
      // `scripting.executeScript` draw the palette with no host permission and no declared content script.
      'activeTab',
    ],
    // The one shortcut (D-05). The command name keys any rebinding the user makes at chrome://extensions/shortcuts:
    // renaming it later silently drops their key.
    commands: {
      'open-palette': {
        suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' },
        description: 'Search your saved items from any page',
      },
    },
    // The palette is an extension-origin iframe drawn on http(s) pages. The dynamic URL stops a page framing it by the
    // known extension id (and hides the id from the page).
    web_accessible_resources: [
      { resources: ['palette.html'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true },
    ],
    // action.openPopup (the no-overlay fallback, 06-04) needs Chrome 127.
    minimum_chrome_version: '127',
    // Reddit and YouTube access is requested at connect time, never at install (least privilege). The YouTube
    // grant covers the inactive Diggit tab on youtube.com and the page-origin requests that tab makes; it adds
    // nothing to connect-src, because those requests are made by the YouTube page itself, not by an extension page.
    // X's only host is x.com (user decision 2026-11-12): no second X domain is added in any mode. The grant covers
    // the Diggit tab or window on x.com that the capture session opens; Diggit makes no request to x.com itself.
    optional_host_permissions: [
      'https://www.reddit.com/*',
      'https://www.youtube.com/*',
      'https://x.com/*',
      // LinkedIn is opt-in: the grant is requested only from the confirm of its risk notice.
      'https://www.linkedin.com/*',
    ],
    // The e2e build cannot click the native permission prompt, so it holds the local fake server's
    // hosts up front. A match pattern without a port matches every port, so the fake server's
    // random port (see e2e/fake-reddit-server.ts) is covered by these two entries.
    ...(mode === 'e2e' ? { host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'] } : {}),
    // The spike build holds Reddit, YouTube and X up front (the probe cannot click the native prompt either).
    ...(mode === 'spike'
      ? {
          host_permissions: [
            'https://www.reddit.com/*',
            'https://www.youtube.com/*',
            'https://x.com/*',
            'https://www.linkedin.com/*',
          ],
        }
      : {}),
    // ORT compiles WebAssembly, which the default extension CSP blocks. `wasm-unsafe-eval` allows WASM
    // compilation only (no eval of strings); there is no remote script source, so ORT's CDN default fails closed.
    // `connect-src` is the platform-level network restriction (WR-06): the extension, the service worker, the
    // offscreen document and its Workers can reach only their own files and Reddit, whatever any library does
    // (ORT loads its .mjs/.wasm itself and bypasses the JS fetch guard in src/embed/env.ts). The e2e build adds the
    // local fake server; `wxt dev` adds its reload server. scripts/assert-build.mjs pins the production string.
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' https://www.reddit.com${
        mode === 'e2e' ? ' http://localhost:* http://127.0.0.1:*' : mode === 'development' ? ' ws://localhost:* http://localhost:*' : ''
      }`,
    },
    action: { default_title: 'Diggit' }, // no default_popup: action.onClicked fires
  }),
  hooks: {
    // The kitchen sink and the eval helper (D-01, D-02) are dev/test pages: built for `--mode e2e`, never for
    // the shipped package.
    'entrypoints:resolved': (wxt, entrypoints) => {
      if (wxt.config.mode !== 'production') return;
      for (const entrypoint of entrypoints) {
        if (entrypoint.name === 'kitchen-sink' || entrypoint.name === 'eval-helper') entrypoint.skipped = true;
      }
    },
  },
});
