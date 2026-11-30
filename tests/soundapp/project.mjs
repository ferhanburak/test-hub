export default {
  repoDir: 'sound-app-v1',
  previewPort: 3210,
  liveUrl: 'https://sound-app-v1.vercel.app',
  // Starts the Firebase emulators and the app built with e2e:build. Nothing reaches the real project.
  previewCommand: 'npm run e2e:serve',
  previewTimeout: 120_000,
  // All local tests share one emulator and one server clock.
  workers: 1,
  devices: {
    local: ['Pixel 7'],
    live: ['Pixel 7', 'iPhone 15'],
  },
};
