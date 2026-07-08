#!/usr/bin/env node
// Crazy Taxi logic tests — pure Node, no browser needed. Run: node test.mjs
// Stubs the browser APIs game.js touches, imports the real game module,
// and drives it frame-by-frame with a deterministic clock.
import assert from 'node:assert/strict';

// ---------- browser stubs ----------
const els = {};
for (const id of ['hud', 'best', 'start', 'gameover', 'finalScore', 'startBtn', 'restartBtn', 'controls']) {
  els[id] = {
    textContent: '',
    onclick: null,
    childNodes: [{ textContent: '' }],
    classList: {
      _s: new Set(id === 'gameover' ? ['hidden'] : []),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
  };
}
// canvas 2d context: absorb any call/property access
const ctxProxy = new Proxy(function () {}, {
  get: () => ctxProxy,
  apply: () => ctxProxy,
  set: () => true,
});
const canvasListeners = {};
const canvas = {
  width: 0, height: 0, getContext: () => ctxProxy,
  addEventListener: (t, f) => (canvasListeners[t] ??= []).push(f),
};
const listeners = {};
let NOW = 0, rafCb = null;
Object.assign(globalThis, {
  window: globalThis,
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener: (t, f) => (listeners[t] ??= []).push(f),
  matchMedia: () => ({ matches: false }),
  document: {
    createElement: () => canvas,
    body: { appendChild() {} },
    getElementById: (id) => els[id],
  },
  localStorage: {
    _s: {},
    getItem(k) { return this._s[k] ?? null; },
    setItem(k, v) { this._s[k] = String(v); },
  },
  performance: { now: () => NOW },
  requestAnimationFrame: (cb) => { rafCb = cb; },
});

await import('./game.js');
const T = globalThis.__test;
const G = T.get;

// ---------- drivers ----------
const FRAME = 1000 / 60;
function frame(ms = FRAME) {
  NOW += ms;
  const cb = rafCb;
  rafCb = null;
  cb(NOW);
}
function sim(seconds) {
  for (let i = 0, n = Math.round(seconds * 60); i < n; i++) frame();
}
function key(code) {
  for (const f of listeners.keydown) f({ code, preventDefault() {} });
}
function touch(x1, y1, x2, y2) {
  const touch1 = { clientX: x1, clientY: y1 }, touch2 = { clientX: x2, clientY: y2 };
  for (const f of canvasListeners.touchstart) f({ changedTouches: [touch1] });
  for (const f of canvasListeners.touchend) f({ changedTouches: [touch2] });
}
function startGame() {
  els.startBtn.onclick();
  frame();
}
function gameIsOver() {
  return !G().playing && !els.gameover.classList.contains('hidden');
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

// ---------- tests ----------
test('boot: game loads, start screen showing, not playing', () => {
  assert.equal(G().playing, false);
  assert.equal(G().lane, 1);
  assert.ok(!els.start.classList.contains('hidden'), 'start overlay visible');
  assert.ok(els.gameover.classList.contains('hidden'), 'game-over overlay hidden');
  assert.ok(rafCb, 'render loop registered');
});

test('boot: desktop (non-touch) leaves the keyboard instructions untouched', () => {
  // this environment's matchMedia stub reports a fine pointer (mouse) — the
  // touch-instructions swap in game.js must not fire in that case
  assert.equal(els.controls.textContent, '', 'controls text left at its default');
});

test('input: keys and touches are ignored before the game starts', () => {
  key('ArrowLeft');
  key('Space');
  touch(400, 400, 250, 400); // would be a left swipe once playing
  assert.equal(G().lane, 1);
  assert.equal(G().vy, 0);
});

test('start: button starts the run and hides the overlay', () => {
  startGame();
  assert.equal(G().playing, true);
  assert.equal(G().distance > 0, true, 'distance accumulates');
  assert.ok(els.start.classList.contains('hidden'));
});

test('driving: distance accrues, speed ramps, HUD shows meters', () => {
  T.set({ nextSpawnAt: 1e9 }); // no obstacles; this test only measures driving
  const s0 = G().speed, d0 = G().distance;
  sim(10);
  const s1 = G().speed, d1 = G().distance;
  assert.ok(d1 > d0 + 190 && d1 < d0 + 230, `~200m in 10s at ~20m/s, got ${d1 - d0}`);
  assert.ok(Math.abs(s1 - (s0 + 3.5)) < 0.1, `speed ramps 0.35/s, got +${s1 - s0}`);
  assert.match(els.hud.childNodes[0].textContent, /^\d+ m$/);
});

test('driving: speed caps at MAX_SPEED (55)', () => {
  T.set({ speed: 54.8, nextSpawnAt: 1e9 });
  sim(2);
  assert.equal(G().speed, 55);
});

test('driving: a long frame stall cannot teleport the taxi (dt clamp)', () => {
  T.set({ speed: 30 });
  const d0 = G().distance;
  frame(2000); // 2s hitch
  assert.ok(G().distance - d0 <= 30 * 0.05 + 0.01, 'one frame advances at most 50ms of travel');
});

test('lanes: arrows switch lanes and clamp to the 3-lane road', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('ArrowLeft');
  assert.equal(G().lane, 0);
  key('ArrowLeft');
  assert.equal(G().lane, 0, 'clamped at left lane');
  key('ArrowRight'); key('ArrowRight');
  assert.equal(G().lane, 2);
  key('ArrowRight');
  assert.equal(G().lane, 2, 'clamped at right lane');
});

test('lanes: taxi slides smoothly to the lane center', () => {
  sim(1);
  assert.ok(Math.abs(G().taxiX - 3) < 0.05, `taxi settles at x=3, got ${G().taxiX}`);
});

test('jump: parabolic arc — apex ~1.4, lands in ~0.75s', () => {
  key('Space');
  let apex = 0, landedAt = null;
  for (let i = 1; i <= 60; i++) {
    frame();
    apex = Math.max(apex, G().taxiY);
    if (landedAt === null && i > 5 && G().taxiY === 0) landedAt = i / 60;
  }
  assert.ok(apex > 1.2 && apex < 1.55, `apex ${apex}`);
  assert.ok(landedAt > 0.6 && landedAt < 0.9, `landed at ${landedAt}s`);
});

test('jump: no double-jump while airborne', () => {
  key('Space');
  sim(0.3);
  const vyMid = G().vy;
  key('Space');
  assert.equal(G().vy, vyMid, 'mid-air Space must not re-launch');
});

test('touch: tap in place jumps', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  touch(400, 400, 405, 403); // tiny movement, well under the tap threshold
  assert.ok(G().vy > 0, 'a stationary tap launches a jump');
});

test('touch: swipe left/right switches lanes, ignoring vertical drags', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  sim(1); // settle into the starting (center) lane
  touch(400, 400, 250, 405); // swipe left
  assert.equal(G().lane, 0, 'swipe left moves to the left lane');
  touch(400, 400, 550, 405); // swipe right
  assert.equal(G().lane, 1, 'swipe right moves back a lane');
  touch(400, 200, 410, 500); // long vertical drag, negligible horizontal movement
  assert.equal(G().lane, 1, 'a vertical swipe is ignored');
});


test('spawning: something appears at 40m, at the far spawn line', () => {
  startGame();
  for (let i = 0; i < 600 && G().distance < 41; i++) frame();
  // the first spawn is an obstacle or a cross-street (~22% chance) — either is valid
  assert.ok(T.obstacles.length >= 1 || T.streets.length >= 1, 'something spawned by 41m');
  const z = T.obstacles[0]?.z ?? T.streets[0]?.z;
  assert.ok(z > -160 && z < -150, 'spawned at z=-160 and moving');
});

test('spawning: all four types occur; every obstacle is survivable', () => {
  T.obstacles.length = 0;
  for (let i = 0; i < 600; i++) T.spawn();
  const kinds = new Set();
  for (const o of T.obstacles) {
    kinds.add(`${o.low}:${Math.round(o.halfW * 100)}`);
    assert.equal(o.z, -160);
    if (o.low) {
      assert.equal(o.h, 0.7);
      assert.ok([1.15, 2.65, 4.15].some((w) => Math.abs(o.halfW - w) < 1e-9), `low width ${o.halfW}`);
    } else {
      assert.equal(o.h, 2.4);
      assert.ok(Math.abs(o.halfW - 1.15) < 1e-9, 'high obstacles span exactly 1 lane');
      assert.ok([-3, 0, 3].includes(o.x), `high obstacle centered on a lane, got ${o.x}`);
    }
    // fairness: jumpable, or at least one lane left open (hitbox math from the game)
    const blockedLanes = [-3, 0, 3].filter((lx) => Math.abs(o.x - lx) < o.halfW + 0.7);
    assert.ok(o.low || blockedLanes.length < 3, 'non-jumpable obstacle must leave a free lane');
  }
  assert.equal(kinds.size, 4, `saw ${kinds.size}/4 obstacle types in 600 spawns`);
  T.obstacles.length = 0;
});

test('collision: driving into a low barrier on the ground ends the game', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  T.obstacles.push({ x: 0, halfW: 1.15, h: 0.7, z: -6, low: true });
  sim(0.35);
  assert.equal(G().playing, false, 'taxi stops on impact, before the catch-up cutscene finishes');
  assert.ok(!gameIsOver(), 'overlay waits for the police cruiser to catch up');
  sim(1.2);
  assert.ok(gameIsOver(), 'game over shows once the cutscene completes');
  assert.match(els.finalScore.textContent, /You drove \d+ m — Best: \d+ m/);
});

test('restart: button resets distance, lane, obstacles, and hides overlay', () => {
  els.restartBtn.onclick();
  frame();
  const s = G();
  assert.equal(s.playing, true);
  assert.ok(s.distance < 1);
  assert.equal(s.lane, 1);
  assert.equal(T.obstacles.length, 0);
  assert.ok(els.gameover.classList.contains('hidden'));
});

test('collision: jumping clears a low barrier', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('Space');
  T.obstacles.push({ x: 0, halfW: 1.15, h: 0.7, z: -6, low: true });
  sim(1);
  assert.equal(G().playing, true, 'airborne taxi passes over the barrier');
});

test('collision: jumping does NOT clear a high sign', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('Space');
  T.obstacles.push({ x: 0, halfW: 1.15, h: 2.4, z: -6, low: false });
  sim(1.8);
  assert.ok(gameIsOver(), 'high obstacles must be dodged, not jumped');
});

test('collision: switching lanes dodges an obstacle', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('ArrowLeft');
  T.obstacles.push({ x: 0, halfW: 1.15, h: 2.4, z: -30, low: false });
  sim(2.2);
  assert.equal(G().playing, true, 'taxi in the left lane survives a center-lane sign');
});

test('despawn: passed obstacles are removed from the world', () => {
  assert.equal(T.obstacles.length, 0, 'dodged obstacle cleaned up after passing the camera');
});

test('streets: spawn mix includes obstacles, empty streets, and trafficked streets', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  T.obstacles.length = 0;
  T.streets.length = 0;
  for (let i = 0; i < 400; i++) T.spawnNext();
  assert.ok(T.obstacles.length > 0, 'regular obstacles still spawn');
  assert.ok(T.streets.length > 0, 'cross-streets spawn');
  const withCar = T.streets.filter((s) => s.car);
  assert.ok(withCar.length > 0, 'some streets have a crossing car');
  assert.ok(withCar.length < T.streets.length, 'some streets are empty');
  for (const s of withCar) {
    assert.equal(s.z, -160, 'streets spawn at the far line');
    assert.ok(Math.abs(s.car.x) >= 15, 'car starts off-road, behind the buildings');
    assert.ok(Math.sign(s.car.vx) === -Math.sign(s.car.x), 'car drives toward the road');
  }
  T.obstacles.length = 0;
  T.streets.length = 0;
});

test('streets: a crossing car in your lane ends the game', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  T.streets.push({ z: -6, car: { x: 0, vx: 0, color: '#333' } });
  sim(1.6);
  assert.ok(gameIsOver(), 'stationary taxi hit by car blocking its lane');
});

test('streets: jumping clears a crossing car', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('Space');
  T.streets.push({ z: -6, car: { x: 0, vx: 0, color: '#333' } });
  sim(1);
  assert.equal(G().playing, true, 'airborne taxi passes over the car');
});

test('streets: switching lanes dodges a crossing car', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  key('ArrowRight');
  T.streets.push({ z: -30, car: { x: 0, vx: 0, color: '#333' } });
  sim(2.2);
  assert.equal(G().playing, true, 'taxi in the right lane survives');
  assert.equal(T.streets.length, 0, 'passed street despawns');
});

test('streets: a moving car intercepts a taxi that stays put', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  // car starts off-road, timed to reach the center lane as the street arrives
  T.streets.push({ z: -30, car: { x: -10, vx: 6.9, color: '#333' } });
  sim(3.0);
  assert.ok(gameIsOver(), 'car crosses into the taxi lane at arrival time');
});

test('police: cruiser follows lane changes with a delay', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  sim(1); // both settled in the center lane
  key('ArrowRight');
  sim(0.15);
  const mid = G();
  assert.ok(mid.taxiX - mid.policeX > 0.5, `police lags mid-switch (taxi ${mid.taxiX}, police ${mid.policeX})`);
  sim(2);
  assert.ok(Math.abs(G().policeX - 3) < 0.1, 'police catches up to the new lane');
});

test('difficulty: spawn gap shrinks from ~1.2–2s early to ~0.6–0.9s late', () => {
  startGame();
  const gapAt = (dist) => {
    T.set({ distance: dist, nextSpawnAt: dist });
    frame();
    const s = G();
    T.obstacles.length = 0;
    return (s.nextSpawnAt - s.distance) / s.speed;
  };
  for (let i = 0; i < 30; i++) {
    const early = gapAt(50), late = gapAt(5000);
    assert.ok(early >= 1.15 && early <= 2.01, `early gap ${early}s`);
    assert.ok(late >= 0.58 && late <= 0.92, `late gap ${late}s`);
  }
});

test('difficulty: obstacle mix gets harsher past 2750m (fewer easy lows, more must-switch highs)', () => {
  const sample = (dist) => {
    T.set({ distance: dist });
    T.obstacles.length = 0;
    for (let i = 0; i < 2000; i++) T.spawn();
    const n = T.obstacles.length;
    const low1 = T.obstacles.filter((o) => o.low && Math.abs(o.halfW - 1.15) < 1e-9).length / n;
    const high1 = T.obstacles.filter((o) => !o.low).length / n;
    T.obstacles.length = 0;
    return { low1, high1 };
  };
  const easy = sample(0), hard = sample(3000);
  assert.ok(Math.abs(easy.low1 - 0.333) < 0.05, `easy low-1-lane ~1/3, got ${easy.low1}`);
  assert.ok(Math.abs(hard.low1 - 0.111) < 0.05, `hard low-1-lane ~1/9, got ${hard.low1}`);
  assert.ok(hard.high1 > easy.high1 + 0.05, `hard mode spawns more high obstacles (easy ${easy.high1}, hard ${hard.high1})`);
});

test('difficulty: cross-streets get more frequent and more trafficked past 2750m', () => {
  const sample = (dist) => {
    T.set({ distance: dist });
    T.obstacles.length = 0;
    T.streets.length = 0;
    for (let i = 0; i < 2000; i++) T.spawnNext();
    const streetShare = T.streets.length / 2000;
    const carShare = T.streets.filter((s) => s.car).length / T.streets.length;
    T.obstacles.length = 0;
    T.streets.length = 0;
    return { streetShare, carShare };
  };
  const easy = sample(0), hard = sample(3000);
  assert.ok(Math.abs(easy.streetShare - 0.22) < 0.05, `easy street share ~0.22, got ${easy.streetShare}`);
  assert.ok(hard.streetShare > easy.streetShare + 0.05, `hard mode has more cross-streets (easy ${easy.streetShare}, hard ${hard.streetShare})`);
  assert.ok(hard.carShare > easy.carShare + 0.05, `hard mode streets are more often trafficked (easy ${easy.carShare}, hard ${hard.carShare})`);
});

test('score: crash records the distance as the high score', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9, distance: 500 });
  T.obstacles.push({ x: 0, halfW: 4.15, h: 2.4, z: -4, low: false });
  sim(1.3);
  assert.ok(gameIsOver());
  const best = Number(localStorage.getItem('crazyTaxiBest'));
  assert.ok(best >= 500, `best saved to localStorage, got ${best}`);
  assert.equal(els.best.textContent, `Best: ${best} m`);
});

test('score: a worse run never lowers the saved best', () => {
  const before = Number(localStorage.getItem('crazyTaxiBest'));
  startGame();
  T.set({ nextSpawnAt: 1e9, distance: 10 });
  T.obstacles.push({ x: 0, halfW: 4.15, h: 2.4, z: -4, low: false });
  sim(1.3);
  assert.ok(gameIsOver());
  assert.equal(Number(localStorage.getItem('crazyTaxiBest')), before);
});

test('police: genuinely slower — the real gap grows with distance until it drops out of view', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9, distance: 0 });
  frame();
  const zNear = G().policeZ;
  T.set({ distance: 3000 });
  frame();
  const zFar = G().policeZ;
  assert.ok(Math.abs(zNear - 2.2) < 0.05, `starts right behind the taxi, got ${zNear}`);
  assert.ok(zFar > zNear, `gap grows with distance (near ${zNear}, far ${zFar})`);
  assert.ok(zFar >= 7.8, `fallen far enough back to be out of view, got ${zFar}`);
});

test('police: jumps in sync with the taxi after the same delay', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9 });
  sim(0.5); // let some history build up before the jump
  key('Space');
  sim(0.15); // well under the 0.3s delay
  assert.ok(G().taxiY > 0, 'taxi is airborne');
  assert.equal(G().policeY, 0, 'police has not started its delayed jump yet');
  sim(0.6); // now past the delay, into the taxi's replayed arc
  assert.ok(G().policeY > 0, "police is airborne, replaying the taxi's jump after the delay");
});

test('crash: police catches up during a short cutscene before Game Over shows', () => {
  startGame();
  T.set({ nextSpawnAt: 1e9, distance: 400 }); // a long-enough run that it has genuinely fallen back
  frame();
  const zBeforeCrash = G().policeZ;
  T.obstacles.push({ x: 0, halfW: 4.15, h: 2.4, z: -4, low: false });
  sim(0.3);
  assert.equal(G().playing, false, 'taxi stops immediately on impact');
  assert.ok(!gameIsOver(), 'overlay is not shown yet — the catch-up cutscene is still playing');
  sim(1.0);
  assert.ok(gameIsOver(), 'overlay appears once the cruiser has caught up');
  assert.ok(G().policeZ < zBeforeCrash, 'cruiser visibly closed the gap during the cutscene');
  assert.ok(Math.abs(G().policeZ - 2.2) < 0.05, 'cruiser is back right behind the taxi');
});

test('resize: canvas tracks the window size', () => {
  globalThis.innerWidth = 999;
  globalThis.innerHeight = 600;
  for (const f of listeners.resize) f();
  assert.equal(canvas.width, 999);
  assert.equal(canvas.height, 600);
});

console.log(`\nAll ${passed} tests passed.`);
