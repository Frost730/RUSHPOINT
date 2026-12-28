import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

// Render only the seven remote players in a full room. No map, HUD or network
// traffic, so draw-call and triangle counts are comparable across machines.
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { exclude: ['three'] },
});
server.middlewares.use('/profile', (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><body style="margin:0"></body>');
});

try {
  await server.listen();
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL ?? 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 520 } });
    await page.goto(new URL('/profile', server.resolvedUrls!.local[0]).href);
    const data = await page.evaluate(async () => {
      // The imports run in the browser against Vite's source modules.
      const three = '/node_modules/three/build/three.module.js';
      const models = '/src/client/playerModel.ts';
      const resources = '/src/client/modelAssets.ts';
      const firstPerson = '/src/client/viewmodel.ts';
      const T: typeof import('three') = await import(three);
      const { RemotePlayerModel }: typeof import('../../src/client/playerModel.js') = await import(models);
      const { PlayerAssets }: typeof import('../../src/client/modelAssets.js') = await import(resources);
      const { Viewmodel }: typeof import('../../src/client/viewmodel.js') = await import(firstPerson);
      const renderer = new T.WebGLRenderer();
      renderer.setSize(1080, 520);
      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(60, 1080 / 520, 0.01, 90);
      camera.position.y = 1;
      scene.add(camera, new T.HemisphereLight(), new T.DirectionalLight());
      const assets = new PlayerAssets();
      const weapons = ['carbine', 'smg', 'shotgun', 'sniper', 'pistol', 'carbine', 'smg'] as const;
      const actors = weapons.map((weapon, i) => {
        const actor = new RemotePlayerModel(assets, i % 2 ? 1 : 0, 'Player' + i, undefined, undefined, false, weapon);
        actor.group.rotation.y = i % 2 ? 0.65 : Math.PI - 0.5;
        scene.add(actor.group);
        return actor;
      });
      function draw() {
        renderer.render(scene, camera);
        const { calls, triangles } = renderer.info.render;
        return { calls, triangles };
      }
      function lineup(distance: number) {
        actors.forEach((actor, i) => {
          actor.group.position.set((i - 3) * 1.06, 0, -distance);
          actor.update(1 / 60, {
            speed: 0, dx: 0, dz: 0, step: 0, pitch: 0.025, alive: true, crouching: false,
            grounded: true, sprinting: false, protected: false, reloading: false, firing: false,
            weaponId: weapons[i], markerVisible: true, shadowOffsetY: 0, reducedMotion: false,
            viewDistanceSq: distance ** 2,
          });
        });
        return draw();
      }
      const near = lineup(4);
      const far = lineup(27);
      const stillFar = lineup(15);
      const restored = lineup(4);
      const stillNear = lineup(15);
      const actor = actors[0];
      const standing = {
        speed: 0, dx: 0, dz: 0, step: 0, pitch: 0, alive: true, crouching: false,
        grounded: true, sprinting: false, protected: false, reloading: false, firing: false,
        weaponId: 'carbine' as const, markerVisible: true, shadowOffsetY: 0,
        reducedMotion: false, viewDistanceSq: 0,
      };
      actor.group.rotation.y = 0;
      for (let i = 0; i < 20; i++) {
        actor.update(1 / 60, { ...standing, dx: 0.1, speed: 6, step: 0.5 });
      }
      const strafing = actor.leftLeg.rotation.z > 0.2 && actor.rightLeg.rotation.z < -0.2;
      const falls = [];
      for (const yaw of [0, Math.PI / 2, -Math.PI / 3]) {
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          actor.group.rotation.y = yaw;
          actor.setFallDirection(x, z);
          actor.update(1 / 60, standing);
          const dead = { ...standing, alive: false, shadowOffsetY: -1 };
          for (let i = 0; i < 40; i++) actor.update(1 / 60, dead);
          const up = new T.Vector3(0, 1, 0).applyQuaternion(actor.bodyRoot.quaternion).applyQuaternion(actor.group.quaternion);
          const fallen = up.x * x + up.z * z > 0.99 && !actor.marker.visible && actor.bodyRoot.position.y < -0.7;
          actor.update(1 / 60, standing);
          falls.push(fallen && actor.bodyRoot.quaternion.w === 1 && actor.bodyRoot.position.lengthSq() === 0 &&
            actor.marker.visible && actor.leftLeg.rotation.z === 0);
        }
      }
      for (const actor of actors) {
        scene.remove(actor.group);
        actor.dispose();
      }
      const view = new Viewmodel(false, assets.weapons.mats);
      camera.add(view.root);
      const first = weapons.slice(0, 5).map(weapon => {
        view.setWeapon(weapon);
        return { weapon, ...draw() };
      });
      camera.remove(view.root);
      view.dispose();
      assets.dispose();
      draw();
      const remaining = { ...renderer.info.memory };
      renderer.dispose();
      return { near, far, stillFar, restored, stillNear, first, remaining, falls, strafing };
    });
    console.table({ near: data.near, far: data.far });
    console.table(data.first);
    assert.ok(data.strafing && data.falls.every(Boolean), 'Remote locomotion, fall direction or respawn pose regressed');
    assert.ok(data.near.calls <= 110 && data.near.triangles > 8000, 'Close-up detail or batching changed');
    assert.ok(data.far.triangles > 0 && data.far.triangles < data.near.triangles * 0.6);
    assert.ok(data.far.calls <= data.near.calls);
    assert.deepEqual(data.stillFar, data.far);
    assert.deepEqual(data.restored, data.near);
    assert.deepEqual(data.stillNear, data.near);
    assert.ok(data.first.every(gun => gun.calls > 0 && gun.calls <= 20));
    assert.equal(data.remaining.textures, 0);
    assert.ok(data.remaining.geometries <= 1, 'Only the built-in sprite quad may remain');
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
