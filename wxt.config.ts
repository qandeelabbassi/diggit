import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  // Function form: the manifest depends on the build mode (CONTEXT Reddit Connection).
  manifest: ({ mode }) => ({
    name: 'Diggit',
    // `storage` holds the persisted theme; `alarms` drives the periodic sync. No cookies, scripting
    // or content scripts: the service worker reads Reddit with the user's own session. The spike
    // and e2e builds add `scripting` so the tab-fetch transport can be probed (02-05); production
    // gains it only if the spike chooses tab-fetch (02-06).
    permissions: [
      'unlimitedStorage',
      'offscreen',
      'storage',
      'alarms',
      ...(mode === 'spike' || mode === 'e2e' ? ['scripting'] : []),
    ],
    // Reddit access is requested at connect time, never at install (least privilege).
    optional_host_permissions: ['https://www.reddit.com/*'],
    // The e2e build cannot click the native permission prompt, so it holds the local fake server's
    // hosts up front. A match pattern without a port matches every port, so the fake server's
    // random port (see e2e/fake-reddit-server.ts) is covered by these two entries.
    ...(mode === 'e2e' ? { host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'] } : {}),
    // The spike build holds Reddit up front (the probe cannot click the native prompt either).
    ...(mode === 'spike' ? { host_permissions: ['https://www.reddit.com/*'] } : {}),
    action: { default_title: 'Diggit' }, // no default_popup: action.onClicked fires
  }),
  hooks: {
    // The kitchen sink is a test fixture: built for `--mode e2e`, never for the shipped package.
    'entrypoints:resolved': (wxt, entrypoints) => {
      if (wxt.config.mode !== 'production') return;
      for (const entrypoint of entrypoints) {
        if (entrypoint.name === 'kitchen-sink') entrypoint.skipped = true;
      }
    },
  },
});
