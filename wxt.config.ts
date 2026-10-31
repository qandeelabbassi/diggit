import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'Diggit',
    // Later plans add permissions only when they need them: `offscreen` in 01-03,
    // `storage` in 01-05. No host permissions, no content scripts.
    permissions: ['unlimitedStorage'],
    action: { default_title: 'Diggit' }, // no default_popup: action.onClicked fires
  },
});
