import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'Diggit',
    // Later plans add permissions only when they need them. `storage` holds the persisted theme.
    // No host permissions, no content scripts.
    permissions: ['unlimitedStorage', 'offscreen', 'storage'],
    action: { default_title: 'Diggit' }, // no default_popup: action.onClicked fires
  },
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
