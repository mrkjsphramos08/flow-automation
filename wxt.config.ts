import path from 'node:path';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

/**
 * WXT Chrome Manifest V3 Configuration for Flow Automation (Phase 1).
 *
 * Permissions follow the principle of least privilege:
 * - sidePanel: Hosts the primary Flow Automation side panel UI alongside Google Flow.
 * - storage: Persists prompts, queue tasks, settings, and download records locally.
 * - downloads: Downloads confirmed generated media assets into project subdirectories.
 * - alarms: Schedules Manifest V3-safe queue ticks and reconciliation checks across service worker restarts.
 *
 * Host permissions are strictly restricted to the Google Flow tool URL.
 */
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  manifest: {
    name: 'Flow Automation',
    short_name: 'Flow Auto',
    description:
      'Local-first AI media production workflow automation and sequential generation queue for Google Flow.',
    version: '0.1.0',
    permissions: ['sidePanel', 'storage', 'downloads', 'alarms'],
    host_permissions: ['https://labs.google/fx/tools/flow*'],
    action: {
      default_title: 'Open Flow Automation Side Panel',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  },
  vite: () => ({
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
  }),
});
