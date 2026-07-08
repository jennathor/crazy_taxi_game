# 🚕 Crazy Taxi

Third-person endless-runner in the browser: drive a taxi down a straight 3-lane road, switch lanes (← → or swipe), jump low obstacles (Space or tap), and survive as long as you can while the speed ramps up. Touch devices get swipe/tap controls automatically, with matching on-screen instructions. Pure Canvas 2D pseudo-3D — no WebGL, no GPU, no dependencies, no build step.

## Run

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server
```

then visit http://localhost:8000.

## Tests

```sh
node test.mjs
```

Pure-Node logic tests — no browser, no dependencies, no framework. The script stubs the browser APIs (canvas, DOM, localStorage, requestAnimationFrame), imports the real `game.js`, and drives it frame-by-frame with a deterministic clock. It exercises:

- **Boot & flow** — start screen state, Start/Restart buttons, overlays, keys ignored before start
- **Driving** — distance accrual, speed ramp rate, speed cap, frame-stall (dt) clamp, HUD format
- **Lanes** — arrow-key switching, clamping at road edges, smooth slide to lane center
- **Touch** — swipe left/right switches lanes, tap in place jumps, vertical drags are ignored, all inputs gated until the game starts; touch devices get swapped-in instructions on the start screen
- **Jump** — arc apex and landing time, no double-jump while airborne
- **Spawning** — first spawn distance, all four obstacle types occur, fairness (non-jumpable obstacles always leave a free lane)
- **Collision** — grounded hit stops the taxi and starts the catch-up cutscene, Game Over only shows once it completes, jump clears low barriers, jump does *not* clear high signs, lane switch dodges, passed obstacles despawn
- **Cross-streets** — spawn mix (empty and trafficked), crossing car hits / is jumped / is dodged, moving car intercepts on time
- **Police** — cruiser replays the taxi's lane changes and jumps after a fixed delay, following distance recedes with the run until it's out of view, catches up and closes the gap during the crash cutscene
- **Difficulty** — spawn gap shrinks from ~1.2–2s early to ~0.6–0.9s by 2500m; past 2750m the obstacle mix shifts harsher (fewer easy single-lane lows, more must-switch highs) and cross-streets get more frequent and more often trafficked
- **Score** — crash saves distance to localStorage, a worse run never lowers the best
- **Resize** — canvas tracks the window

The tests reach game internals through the small `window.__test` hook at the bottom of `game.js`; it's inert during normal play.
