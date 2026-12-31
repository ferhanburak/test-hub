import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page keeps a GitHub token in the browser, so the published build may only
// run its own code and talk to GitHub. Left out in dev: Vite needs inline code there.
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'self' https://api.github.com https://raw.githubusercontent.com",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const contentPolicy = {
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
    { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
  ],
};

// Relative base so the build works on GitHub Pages (/test-hub/) and locally.
export default defineConfig({
  base: './',
  plugins: [react(), contentPolicy],
  // live-sites.json is one folder up, shared with the live-watch workflow.
  server: { port: 5180, fs: { allow: ['..'] } },
  preview: { port: 5181 },
});
