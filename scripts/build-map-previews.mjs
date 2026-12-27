// Run after editing a map, texture or preview camera. Use the same renderer as
// the map picker so the APK can display the six previews without GPU readback.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { exclude: ['three'] },
});
vite.middlewares.use('/previews', (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><canvas></canvas>');
});

try {
  await vite.listen();
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL ?? 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    const failures = [];
    page.on('response', r => { if (!r.ok()) failures.push(r.url()); });
    page.on('requestfailed', r => failures.push(r.url()));
    await page.goto(new URL('/previews', vite.resolvedUrls.local[0]).href);
    const previews = await page.evaluate(async () => {
      const { GameEngine } = await import('/src/client/engine.ts');
      const { defaultSettings } = await import('/src/client/settings.ts');
      const { preloadMapTextures } = await import('/src/client/materials.ts');
      const { MAP_LIST } = await import('/src/shared/maps/index.ts');
      await new Promise(resolve => preloadMapTextures(resolve));
      const settings = { ...defaultSettings(), quality: 'low' };
      const engine = new GameEngine({
        canvas: document.querySelector('canvas'),
        getSettings: () => settings,
        network: {}, onScoreToggle() {}, onMenuToggle() {}, onHudFrame() {}, onPointerLockChange() {},
      });
      const images = MAP_LIST.map(({ id }) => [id, engine.renderMapPreview(id)]);
      engine.dispose();
      return images;
    });
    if (failures.length) throw new Error('Failed assets ' + failures.join(', '));
    await mkdir('public/map-previews', { recursive: true });
    for (const [id, url] of previews) {
      const data = Buffer.from(url.split(',')[1], 'base64');
      if (!url.startsWith('data:image/jpeg;base64,') || data.length < 2000) throw new Error(id);
      await writeFile('public/map-previews/' + id + '.jpg', data);
      console.log(id, data.length, 'bytes');
    }
  } finally {
    await browser.close();
  }
} finally {
  await vite.close();
}
