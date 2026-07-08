# Crazy Taxi — Plan

Browser endless-runner: third-person taxi on a straight 3-lane road, dodge/jump obstacles, survive as long as possible.

## Stack

- **Three.js** (via CDN import map, pinned version) — real 3D scene, no build step.
- **Vanilla JS + one HTML file + one JS module** (`index.html`, `game.js`). No bundler, no framework, no npm.
- Runs by opening `index.html` (or any static server).

## Scene

- Perspective camera fixed behind/above the taxi, looking down the road.
- Straight road plane, 3 lanes with painted dashes; grass/ground on both sides.
- Taxi = simple box-based yellow car (boxes for body/cabin/wheels). No model files.
- Hemisphere + directional light. Fog for the horizon fade.
- Illusion of motion: taxi stays near z=0, obstacles and road dashes move toward the camera.

## Gameplay

- **Start:** big green Start button overlaying the canvas. Click → game runs.
- **Speed:** starts constant, slowly ramps up over time.
- **Lanes:** ←/→ arrows switch lanes (smooth slide, clamped to 3 lanes).
- **Jump:** spacebar, simple parabolic arc; ignored while already airborne.
- **Obstacles**, spawned at random intervals/lanes from a weighted list:
  1. Low, 1 lane — jump over it or change lanes.
  2. High, 1 lane — must change lanes (too tall to jump).
  3. Low, spanning 2 lanes — jump or use the free lane.
  4. Low, spanning all 3 lanes — jump is the only escape.
  - Fairness guard: never spawn an impossible wall (high obstacles never cover all lanes; keep minimum gap between spawns so a reaction is possible).
- **Collision:** AABB overlap of taxi vs obstacle (jump height clears low ones). Hit → game over.
- **Score:** distance counter (HUD, top corner). High score in `localStorage`.
- **Game over:** overlay with score + best + green Restart button → resets state.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Canvas container, HUD, Start/Game-Over overlays, CSS, import map |
| `game.js` | Everything: scene setup, input, spawn logic, collision, game loop |
| `README.md` | One paragraph + how to run |

## Steps

1. `index.html` with overlay UI + Three.js import map.
2. `game.js`: static scene (road, lanes, taxi, lighting, camera).
3. Motion loop + lane switching + jump.
4. Obstacle spawning (weighted types) + collision + game over/restart.
5. Score/high-score HUD + speed ramp.
6. Playtest in browser, tune speeds/gaps.
