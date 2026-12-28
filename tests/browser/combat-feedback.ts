import type { Browser } from 'playwright-core';

// Exercise the actual HUD in isolation so that aiming, networking and frame
// scheduling cannot affect checks for short-lived visual cues.
export async function verifyCombatFeedback(browser: Browser): Promise<void> {
  const page = await browser.newPage();
  try {
    await page.route('http://localhost/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/') return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><div id="hud-combat"></div><div class="hud-hp" data-state="critical"></div>',
      });
      if (url.pathname === '/client/combatHud.js' || url.pathname === '/shared/constants.js') {
        return route.fulfill({ path: 'dist/tests/src' + url.pathname });
      }
      return route.abort();
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({ path: 'src/client/styles.css' });
    await page.evaluate(async url => {
      const { CombatHud } = await import(url) as typeof import('../../src/client/combatHud.js');
      const root = document.getElementById('hud-combat')!;
      const hud = new CombatHud(root);
      const marker = root.querySelector<HTMLElement>('#hud-hit-marker')!;
      const width = () => marker.getBoundingClientRect().width;
      const normal = width();
      const hit = { v: 1, t: 'hit_confirm', tid: 2, hs: false, dmg: 25, kill: false } as const;
      hud.hit(hit, false, false);
      if (width() <= normal || marker.getAnimations().length) throw new Error('Expected a HUD-driven hit pulse');
      hud.update(performance.now() + 120, 0);
      if (width() !== normal) throw new Error('Hit marker did not settle');
      hud.hit({ ...hit, kill: true }, false, true);
      if (width() !== normal || !marker.classList.contains('kill')) throw new Error('Reduced motion kill cue');

      const arc = root.querySelector<HTMLCanvasElement>('#hud-dmg-dir')!.getContext('2d')!;
      const flash = root.querySelector<HTMLCanvasElement>('#hud-dmg-vig')!.getContext('2d')!;
      const alpha = (ctx: CanvasRenderingContext2D, x: number, y: number) =>
        ctx.getImageData(ctx.canvas.width * x, ctx.canvas.height * y, 1, 1).data[3];
      const damage = { v: 1, t: 'took_damage', aid: 2, dmg: 78, hs: false, fx: 0, fz: -400 } as const;
      hud.damage(damage, 0, 0, 0, false);
      const now = performance.now();
      hud.update(now, 0);
      const edge = alpha(flash, 0.5, 0);
      if (!edge || alpha(flash, 0.5, 0.5)) throw new Error('Damage should tint only the edges');
      if (!alpha(arc, 0.5, 0.08)) throw new Error('Missing frontal damage arrow');
      hud.update(now + 300, Math.PI / 2);
      if (alpha(flash, 0.5, 0) || alpha(arc, 0.5, 0.08) || !alpha(arc, 0.92, 0.5)) {
        throw new Error('Flash should expire while the arrow tracks the camera');
      }
      hud.update(now + 900, 0);
      if (alpha(arc, 0.92, 0.5) || marker.classList.contains('show')) throw new Error('Stale damage cue');

      hud.damage(damage, 0, 0, 0, true);
      hud.update(performance.now(), 0);
      const reduced = alpha(flash, 0.5, 0);
      if (!reduced || reduced >= edge) throw new Error('Expected a softer reduced motion flash');
      hud.reset();
      if (alpha(arc, 0.5, 0.08) || alpha(flash, 0.5, 0)) throw new Error('Reset left damage on screen');
      const hp = document.querySelector('.hud-hp')!;
      if (!getComputedStyle(hp).borderTopColor.startsWith('rgba(')) throw new Error('Opaque critical HP border');
    }, '/client/combatHud.js');
  } finally {
    await page.close();
  }
}
