// Crazy Taxi — Canvas 2D pseudo-3D renderer. No WebGL/GPU needed.

// ---------- constants ----------
const LANE_X = [-3, 0, 3];
const LANE_W = 3;
const ROAD_HALF = 5;            // road edge lines at ±4.5
const SPAWN_Z = -160;
const DESPAWN_Z = 7;
const START_SPEED = 20;
const MAX_SPEED = 55;
const SPEED_RAMP = 0.35;        // units/s gained per second
const JUMP_V = 7.5;
const GRAVITY = 20;
const LOW_H = 0.7;              // low obstacles clear if taxi is above this
const TAXI_HALF_W = 0.9, TAXI_HALF_L = 1.6;

// camera: behind/above the taxi looking down -z
const CAM_H = 4.2, CAM_Z = 8.5, FOCAL = 420;

// ---------- canvas ----------
const canvas = document.createElement('canvas');
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d');
let W, H, HORIZON;
function resize() {
  W = canvas.width = innerWidth;
  H = canvas.height = innerHeight;
  HORIZON = Math.round(H * 0.38);
}
resize();
addEventListener('resize', resize);

let camX = 0;
function project(x, y, z) {
  const s = FOCAL / (CAM_Z - z);  // callers must keep z < CAM_Z
  return { x: W / 2 + (x - camX) * s, y: HORIZON + (CAM_H - y) * s, s };
}

function quad(a, b, c, d, color, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
  ctx.fill();
  ctx.globalAlpha = 1;
}

// flat strip on the ground plane between z1 (far) and z2 (near)
function groundStrip(x1, x2, z1, z2, color, alpha = 1) {
  quad(project(x1, 0, z1), project(x2, 0, z1), project(x2, 0, z2), project(x1, 0, z2), color, alpha);
}

// ---------- scenery: looping city blocks, trees, shrubs ----------
// several rows per side, near to far, so the skyline reaches the screen
// edges instead of leaving a gap of bare ground/sky at the sides
const SCEN_LOOP = 240;
const BLDG_COLORS = ['#8d99ae', '#bc9a7f', '#a26769', '#7f8c8d', '#9a8c98', '#b8b0a1'];
const BLDG_ROWS = [{ near: 8, far: 13 }, { near: 15, far: 26 }, { near: 28, far: 55 }];
const scenery = [];
for (const side of [-1, 1]) {
  for (const row of BLDG_ROWS) {
    for (let z = -SCEN_LOOP; z < 0;) {
      const w = 5 + Math.random() * 4;
      scenery.push({
        kind: 'bldg', z, w, depth: 4,
        x: side * (row.near + Math.random() * (row.far - row.near) + w / 2),
        h: 3.5 + Math.random() * 5.5,
        color: BLDG_COLORS[Math.floor(Math.random() * BLDG_COLORS.length)],
        win: Math.random() < 0.3 ? '#ffd97a' : '#2f3b46',
      });
      z += w + 2 + Math.random() * 4;
    }
  }
  for (let z = -SCEN_LOOP; z < 0;) {
    scenery.push(Math.random() < 0.6
      ? { kind: 'tree', z, x: side * (6.2 + Math.random()), h: 2.2 + Math.random() * 1.3 }
      : { kind: 'shrub', z, x: side * (6.2 + Math.random() * 1.5) });
    z += 7 + Math.random() * 8;
  }
}

// ---------- clouds ----------
const clouds = Array.from({ length: 6 }, () => ({
  x: Math.random(), y: 0.1 + Math.random() * 0.6, r: 26 + Math.random() * 40, v: 3 + Math.random() * 7,
}));
let cloudT = 0;

// ---------- difficulty tiers ----------
const HARD_DISTANCE = 2750; // past here: harsher obstacle mix + denser traffic

// ---------- obstacle types ----------
// weighted list: lanes = how many lanes blocked, low = jumpable
const OBSTACLE_TYPES = [
  { lanes: 1, low: true,  weight: 3 },  // low, 1 lane
  { lanes: 1, low: false, weight: 3 },  // high, 1 lane — must switch
  { lanes: 2, low: true,  weight: 2 },  // low, 2 lanes
  { lanes: 3, low: true,  weight: 1 },  // low, full road — jump only
];
// past HARD_DISTANCE: fewer easy single-lane-low, more must-switch and full-width
const HARD_OBSTACLE_TYPES = [
  { lanes: 1, low: true,  weight: 1 },
  { lanes: 1, low: false, weight: 4 },
  { lanes: 2, low: true,  weight: 2 },
  { lanes: 3, low: true,  weight: 2 },
];

function weightedPick(list) {
  const sum = list.reduce((s, t) => s + t.weight, 0);
  let r = Math.random() * sum;
  for (const t of list) { if ((r -= t.weight) < 0) return t; }
  return list[0];
}
function pickType() {
  return weightedPick(distance >= HARD_DISTANCE ? HARD_OBSTACLE_TYPES : OBSTACLE_TYPES);
}

// ---------- cross streets ----------
// perpendicular side street; a car crosses it more and more often as
// distance grows, timed to reach a random lane as the street reaches the
// taxi — jump it or switch lanes
const STREET_CAR_CHANCE = 0.6, STREET_CAR_CHANCE_HARD = 0.8;
const streets = [];
const CAR_COLORS = ['#3498db', '#e74c3c', '#9b59b6', '#16a085', '#5d6d7e'];
const CAR_HALF_W = 1.6;   // car length along x (it drives sideways)
function spawnStreet() {
  let car = null;
  const carChance = distance >= HARD_DISTANCE ? STREET_CAR_CHANCE_HARD : STREET_CAR_CHANCE;
  if (Math.random() < carChance) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    const startX = -dir * (15 + Math.random() * 5);  // emerges from behind the buildings
    const aim = LANE_X[Math.floor(Math.random() * 3)];
    const eta = -SPAWN_Z / speed;                    // time until the street reaches the taxi
    car = { x: startX, vx: (aim - startX) / eta, color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)] };
  }
  streets.push({ z: SPAWN_Z, car });
}

const obstacles = [];
function spawnObstacle() {
  const type = pickType();
  const h = type.low ? LOW_H : 2.4;
  const width = type.lanes * LANE_W - 0.7;
  let x = 0;
  if (type.lanes === 1) x = LANE_X[Math.floor(Math.random() * 3)];
  if (type.lanes === 2) x = Math.random() < 0.5 ? -LANE_W / 2 : LANE_W / 2;
  obstacles.push({ x, halfW: width / 2, h, z: SPAWN_Z, low: type.low });
}

const STREET_CHANCE = 0.22, STREET_CHANCE_HARD = 0.35;
function spawnNext() {
  const streetChance = distance >= HARD_DISTANCE ? STREET_CHANCE_HARD : STREET_CHANCE;
  if (Math.random() < streetChance) spawnStreet();
  else spawnObstacle();
}

// ---------- state & input ----------
const hud = document.getElementById('hud');
const bestEl = document.getElementById('best');
const startOverlay = document.getElementById('start');
const overOverlay = document.getElementById('gameover');
const finalScoreEl = document.getElementById('finalScore');

let playing = false;
let lane = 1, taxiX = 0, taxiY = 0, vy = 0;
let speed = START_SPEED, distance = 0, nextSpawnAt = 0, dashScroll = 0;
let best = Number(localStorage.getItem('crazyTaxiBest') || 0);
bestEl.textContent = best ? `Best: ${best} m` : '';

// ---------- pursuing police cruiser ----------
// replays the taxi's exact lane + jump path after a fixed delay. The
// cruiser is genuinely a bit slower than the taxi, so the real gap between
// them grows with distance driven — rendered as z increasing from "right
// behind you" toward the camera's own following distance, at which point
// it has fallen so far back it's behind the camera and drops out of view.
// (z must grow toward the camera, not shrink toward the horizon: the
// horizon is the "ahead" vanishing point in this camera, so anything that
// shrinks toward it reads as driving away forward, not falling behind.)
const POLICE_Z_INITIAL = 2.2;     // "right behind you" render depth
const POLICE_GAP_RATE = 0.009;    // extra depth gained per meter driven (how much slower it is)
const POLICE_Z_VISIBLE_MAX = 7.8; // beyond this it's essentially at the camera — stop drawing
const POLICE_DELAY = 0.3;         // seconds behind the taxi's own lane/jump path
const CRASH_DURATION = 0.7;       // catch-up cutscene length on Game Over
let policeX = 0, policeY = 0, policeZ = POLICE_Z_INITIAL;
let playTime = 0, history = [];
let crashing = false, crashT = 0, crashStartZ = POLICE_Z_INITIAL;

function pushHistory() {
  history.push({ t: playTime, x: taxiX, y: taxiY });
  const cutoff = playTime - POLICE_DELAY - 0.5;
  while (history.length > 1 && history[1].t < cutoff) history.shift();
}
function sampleDelayed() {
  const target = playTime - POLICE_DELAY;
  if (history.length === 0 || target <= history[0].t) {
    const h0 = history[0] || { x: 0, y: 0 };
    return { x: h0.x, y: h0.y };
  }
  for (let i = history.length - 1; i >= 1; i--) {
    if (history[i - 1].t <= target) {
      const a = history[i - 1], b = history[i];
      const f = b.t > a.t ? (target - a.t) / (b.t - a.t) : 0;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
  }
  const last = history[history.length - 1];
  return { x: last.x, y: last.y };
}

addEventListener('keydown', (e) => {
  if (!playing) return;
  if (e.code === 'ArrowLeft') lane = Math.max(0, lane - 1);
  if (e.code === 'ArrowRight') lane = Math.min(2, lane + 1);
  if (e.code === 'Space') {
    e.preventDefault();
    if (taxiY === 0) vy = JUMP_V;
  }
});

// touch controls: swipe left/right to change lanes, tap in place to jump
const TAP_MAX_MOVE = 15, SWIPE_MIN_MOVE = 40;
let touchX = 0, touchY = 0;
canvas.addEventListener('touchstart', (e) => {
  const t = e.changedTouches[0];
  touchX = t.clientX; touchY = t.clientY;
}, { passive: true });
canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
canvas.addEventListener('touchend', (e) => {
  if (!playing) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touchX, dy = t.clientY - touchY;
  if (Math.abs(dx) < TAP_MAX_MOVE && Math.abs(dy) < TAP_MAX_MOVE) {
    if (taxiY === 0) vy = JUMP_V;
  } else if (Math.abs(dx) > SWIPE_MIN_MOVE && Math.abs(dx) > Math.abs(dy)) {
    lane = dx < 0 ? Math.max(0, lane - 1) : Math.min(2, lane + 1);
  }
});

// swap the start-screen instructions for touch devices
const isTouchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouchDevice) {
  document.getElementById('controls').textContent = 'Swipe to change lanes · Tap to jump';
}

function start() {
  obstacles.length = 0;
  streets.length = 0;
  lane = 1; taxiX = 0; taxiY = 0; vy = 0;
  speed = START_SPEED; distance = 0; nextSpawnAt = 40;
  policeX = 0; policeY = 0; policeZ = POLICE_Z_INITIAL;
  playTime = 0; history = [];
  crashing = false; crashT = 0;
  startOverlay.classList.add('hidden');
  overOverlay.classList.add('hidden');
  playing = true;
}
document.getElementById('startBtn').onclick = start;
document.getElementById('restartBtn').onclick = start;

function finalizeGameOver() {
  const score = Math.floor(distance);
  best = Math.max(best, score);
  localStorage.setItem('crazyTaxiBest', best);
  bestEl.textContent = `Best: ${best} m`;
  finalScoreEl.textContent = `You drove ${score} m — Best: ${best} m`;
  overOverlay.classList.remove('hidden');
}

// on impact: freeze the run and let the trailing cruiser close the gap
// before the Game Over screen appears
function crash() {
  if (crashing) return;
  playing = false;
  crashing = true;
  crashT = 0;
  crashStartZ = policeZ;
  policeX = taxiX;
  policeY = 0;
}

// ---------- drawing: scenery ----------
function drawBuilding(b, alpha) {
  const zf = b.z, zb = b.z - b.depth, hw = b.w / 2;
  if (zf > CAM_Z - 2.5) return;
  // roof
  quad(project(b.x - hw, b.h, zb), project(b.x + hw, b.h, zb),
       project(b.x + hw, b.h, zf), project(b.x - hw, b.h, zf), '#55606b', alpha);
  // side wall facing the road, shaded
  const xin = b.x - Math.sign(b.x) * hw;
  const sTL = project(xin, b.h, zb), sTR = project(xin, b.h, zf);
  const sBR = project(xin, 0, zf), sBL = project(xin, 0, zb);
  quad(sTL, sTR, sBR, sBL, b.color, alpha);
  quad(sTL, sTR, sBR, sBL, 'rgba(0,0,0,0.25)', alpha);
  // front face + window grid
  const tl = project(b.x - hw, b.h, zf), br = project(b.x + hw, 0, zf);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = b.color;
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  ctx.fillStyle = b.win;
  const cols = Math.max(2, Math.round(b.w / 1.4)), rows = Math.max(2, Math.round(b.h / 1.3));
  const fw = (br.x - tl.x) / cols, fh = (br.y - tl.y) / rows;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      ctx.fillRect(tl.x + c * fw + fw * 0.25, tl.y + r * fh + fh * 0.22, fw * 0.5, fh * 0.45);
  ctx.globalAlpha = 1;
}

function drawTree(t, alpha) {
  if (t.z > CAM_Z - 1.2) return;
  const b = project(t.x, 0, t.z), u = b.s;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#6b4a2b';
  ctx.fillRect(b.x - 0.07 * u, b.y - t.h * u, 0.14 * u, t.h * u);
  const ty = b.y - t.h * u;
  ctx.fillStyle = '#2e7d32';
  ctx.beginPath();
  ctx.ellipse(b.x, ty, 0.85 * u, 0.72 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#388e3c';
  ctx.beginPath();
  ctx.ellipse(b.x - 0.28 * u, ty + 0.22 * u, 0.5 * u, 0.4 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawShrub(t, alpha) {
  if (t.z > CAM_Z - 1.2) return;
  const b = project(t.x, 0, t.z), u = b.s;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#2e7d32';
  ctx.beginPath();
  ctx.ellipse(b.x, b.y - 0.22 * u, 0.55 * u, 0.3 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#43a047';
  ctx.beginPath();
  ctx.ellipse(b.x + 0.2 * u, b.y - 0.28 * u, 0.3 * u, 0.2 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

// ---------- drawing: obstacles ----------
// low: construction barrier — striped plank on legs
function drawBarrier(o, alpha) {
  const zf = o.z + 0.4;
  if (zf > CAM_Z - 0.8) return;
  const u = FOCAL / (CAM_Z - zf);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#4a4a4a';
  const n = Math.max(2, Math.round(o.halfW / 1.1) + 1);
  for (let i = 0; i < n; i++) {
    const lx = o.x - o.halfW + 0.2 + (o.halfW * 2 - 0.4) * (i / (n - 1));
    const pb = project(lx, 0, zf), pt = project(lx, 0.42, zf);
    ctx.fillRect(pb.x - 0.05 * u, pt.y, 0.1 * u, pb.y - pt.y);
  }
  const tl = project(o.x - o.halfW, LOW_H, zf), br = project(o.x + o.halfW, 0.38, zf);
  const pw = br.x - tl.x, ph = br.y - tl.y;
  ctx.fillStyle = '#f5f5f5';
  ctx.fillRect(tl.x, tl.y, pw, ph);
  ctx.save();
  ctx.beginPath(); ctx.rect(tl.x, tl.y, pw, ph); ctx.clip();
  ctx.fillStyle = '#e8630a';
  const sw = Math.max(6, 0.4 * u);
  for (let sx = tl.x - ph; sx < tl.x + pw; sx += 2 * sw) {
    ctx.beginPath();
    ctx.moveTo(sx, br.y); ctx.lineTo(sx + sw, br.y);
    ctx.lineTo(sx + sw + ph, tl.y); ctx.lineTo(sx + ph, tl.y);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(40,40,40,0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(tl.x, tl.y, pw, ph);
  ctx.globalAlpha = 1;
}

// high: tall roadside sign — posts + panel with no-entry symbol
function drawSign(o, alpha) {
  const zf = o.z + 0.4;
  if (zf > CAM_Z - 0.8) return;
  const u = FOCAL / (CAM_Z - zf);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#7d8a91';
  for (const px of [o.x - o.halfW + 0.25, o.x + o.halfW - 0.25]) {
    const pb = project(px, 0, zf), pt = project(px, 1.25, zf);
    ctx.fillRect(pb.x - 0.06 * u, pt.y, 0.12 * u, pb.y - pt.y);
  }
  const tl = project(o.x - o.halfW, o.h, zf), br = project(o.x + o.halfW, 1.15, zf);
  const pw = br.x - tl.x, ph = br.y - tl.y;
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(tl.x, tl.y, pw, ph);
  const lw = Math.max(2, 0.07 * u);
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = lw;
  ctx.strokeRect(tl.x + lw / 2, tl.y + lw / 2, pw - lw, ph - lw);
  const cx = tl.x + pw / 2, cy = tl.y + ph / 2, r = Math.min(pw, ph) * 0.32;
  ctx.fillStyle = '#c0392b';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillRect(cx - r * 0.7, cy - r * 0.18, r * 1.4, r * 0.36);
  ctx.globalAlpha = 1;
}

// traffic light at a cross-street intersection: green when the street is
// clear, red when a car is crossing it
function drawStoplight(st, alpha) {
  if (st.z > CAM_Z - 1) return;
  const on = st.car ? '#ff2222' : '#22cc44';
  const glow = st.car ? 'rgba(255,34,34,0.35)' : 'rgba(34,204,68,0.35)';
  for (const side of [-1, 1]) {
    const px = side * (ROAD_HALF + 0.6); // hugs the road edge, clear of the tree/shrub band
    const pb = project(px, 0, st.z), pt = project(px, 3.2, st.z);
    const u = pb.s;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#555';
    ctx.fillRect(pb.x - 0.06 * u, pt.y, 0.12 * u, pb.y - pt.y);
    const headB = project(px, 3.2, st.z), headT = project(px, 4.1, st.z);
    ctx.fillStyle = '#222';
    ctx.fillRect(headB.x - 0.35 * u, headT.y, 0.7 * u, headB.y - headT.y);
    const cy = (headB.y + headT.y) / 2;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(headB.x, cy, 0.45 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = on;
    ctx.beginPath();
    ctx.arc(headB.x, cy, 0.26 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// crossing car, seen from the side
function drawCar(car, z, alpha) {
  if (z > CAM_Z - 1) return;
  const p = project(car.x, 0, z), u = p.s;
  ctx.globalAlpha = alpha * 0.3;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, 1.7 * u, 0.22 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = car.color;
  ctx.fillRect(p.x - 1.6 * u, p.y - 0.72 * u, 3.2 * u, 0.54 * u);
  ctx.fillRect(p.x - 0.8 * u, p.y - 1.12 * u, 1.6 * u, 0.44 * u);
  ctx.fillStyle = '#333c44';
  ctx.fillRect(p.x - 0.65 * u, p.y - 1.05 * u, 1.3 * u, 0.32 * u);
  ctx.fillStyle = '#222';
  for (const wx of [-0.95, 0.95]) {
    ctx.beginPath();
    ctx.arc(p.x + wx * u, p.y - 0.2 * u, 0.26 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---------- drawing: taxi & sky ----------
function drawTaxi() {
  const g = project(taxiX, 0, 0);       // ground point (shadow)
  const p = project(taxiX, taxiY, 0);   // taxi base (rises with jump)
  const u = p.s;

  ctx.globalAlpha = 0.3;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(g.x, g.y, 1.1 * u, 0.28 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // wheels
  ctx.fillStyle = '#222';
  ctx.fillRect(p.x - 0.98 * u, p.y - 0.34 * u, 0.34 * u, 0.36 * u);
  ctx.fillRect(p.x + 0.64 * u, p.y - 0.34 * u, 0.34 * u, 0.36 * u);
  // body
  ctx.fillStyle = '#ffc400';
  ctx.fillRect(p.x - 0.9 * u, p.y - 1.0 * u, 1.8 * u, 0.8 * u);
  // checker band
  const sq = 0.15 * u;
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? '#fff' : '#111';
    ctx.fillRect(p.x - 0.9 * u + i * sq, p.y - 0.62 * u, sq, sq);
  }
  // bumper + license plate
  ctx.fillStyle = '#8f979c';
  ctx.fillRect(p.x - 0.95 * u, p.y - 0.34 * u, 1.9 * u, 0.16 * u);
  ctx.fillStyle = '#eee';
  ctx.fillRect(p.x - 0.28 * u, p.y - 0.33 * u, 0.56 * u, 0.14 * u);
  // tail lights
  ctx.fillStyle = '#e11';
  ctx.fillRect(p.x - 0.88 * u, p.y - 0.46 * u, 0.22 * u, 0.12 * u);
  ctx.fillRect(p.x + 0.66 * u, p.y - 0.46 * u, 0.22 * u, 0.12 * u);
  // cabin + rear window + headrests
  ctx.fillStyle = '#ffc400';
  ctx.fillRect(p.x - 0.72 * u, p.y - 1.5 * u, 1.44 * u, 0.52 * u);
  ctx.fillStyle = '#333c44';
  ctx.fillRect(p.x - 0.58 * u, p.y - 1.44 * u, 1.16 * u, 0.38 * u);
  ctx.fillStyle = '#222';
  ctx.fillRect(p.x - 0.4 * u, p.y - 1.36 * u, 0.2 * u, 0.18 * u);
  ctx.fillRect(p.x + 0.2 * u, p.y - 1.36 * u, 0.2 * u, 0.18 * u);
  // roof sign
  ctx.fillStyle = '#111';
  ctx.fillRect(p.x - 0.3 * u, p.y - 1.72 * u, 0.6 * u, 0.22 * u);
  ctx.fillStyle = '#ffd400';
  ctx.font = `bold ${Math.round(0.16 * u)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TAXI', p.x, p.y - 1.6 * u);
}

function drawPolice() {
  if (policeZ >= POLICE_Z_VISIBLE_MAX) return; // fallen far enough behind to be out of view
  const g = project(policeX, 0, policeZ);
  const p = project(policeX, policeY, policeZ);
  const u = p.s;

  ctx.globalAlpha = 0.3;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(g.x, g.y, 1.1 * u, 0.28 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // wheels
  ctx.fillStyle = '#222';
  ctx.fillRect(p.x - 0.98 * u, p.y - 0.34 * u, 0.34 * u, 0.36 * u);
  ctx.fillRect(p.x + 0.64 * u, p.y - 0.34 * u, 0.34 * u, 0.36 * u);
  // body: white with black lower band
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(p.x - 0.9 * u, p.y - 1.0 * u, 1.8 * u, 0.8 * u);
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(p.x - 0.9 * u, p.y - 0.62 * u, 1.8 * u, 0.28 * u);
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(0.15 * u)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('POLICE', p.x, p.y - 0.48 * u);
  // bumper + plate
  ctx.fillStyle = '#8f979c';
  ctx.fillRect(p.x - 0.95 * u, p.y - 0.34 * u, 1.9 * u, 0.16 * u);
  ctx.fillStyle = '#eee';
  ctx.fillRect(p.x - 0.28 * u, p.y - 0.33 * u, 0.56 * u, 0.14 * u);
  // cabin + rear window
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(p.x - 0.72 * u, p.y - 1.5 * u, 1.44 * u, 0.52 * u);
  ctx.fillStyle = '#333c44';
  ctx.fillRect(p.x - 0.58 * u, p.y - 1.44 * u, 1.16 * u, 0.38 * u);
  // flashing lightbar
  const flash = cloudT % 0.6 < 0.3;
  ctx.fillStyle = flash ? '#ff2222' : '#7a0000';
  ctx.fillRect(p.x - 0.4 * u, p.y - 1.66 * u, 0.36 * u, 0.16 * u);
  ctx.fillStyle = flash ? '#003a8c' : '#2277ff';
  ctx.fillRect(p.x + 0.04 * u, p.y - 1.66 * u, 0.36 * u, 0.16 * u);
}

function drawClouds() {
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = 0.9;
  for (const c of clouds) {
    const span = W + 4 * c.r;
    const cx = ((c.x * span + cloudT * c.v) % span) - 2 * c.r;
    const cy = c.y * HORIZON * 0.75 + c.r * 0.3;
    ctx.beginPath();
    ctx.ellipse(cx, cy, c.r, c.r * 0.55, 0, 0, Math.PI * 2);
    ctx.ellipse(cx - c.r * 0.8, cy + c.r * 0.15, c.r * 0.6, c.r * 0.35, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + c.r * 0.8, cy + c.r * 0.18, c.r * 0.65, c.r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function render() {
  // sky + clouds + ground
  ctx.fillStyle = '#87ceeb';
  ctx.fillRect(0, 0, W, HORIZON);
  drawClouds();
  ctx.fillStyle = '#3e9b3e';
  ctx.fillRect(0, HORIZON, W, H - HORIZON);

  // sidewalks + road + edge lines
  groundStrip(-7, -ROAD_HALF, -200, CAM_Z - 1, '#a8a8a8');
  groundStrip(ROAD_HALF, 7, -200, CAM_Z - 1, '#a8a8a8');
  groundStrip(-ROAD_HALF, ROAD_HALF, -200, CAM_Z - 1, '#3a3a3a');
  groundStrip(-4.65, -4.5, -200, CAM_Z - 1, '#ffcc00');
  groundStrip(4.5, 4.65, -200, CAM_Z - 1, '#ffcc00');

  // scrolling lane dashes at the two lane separators
  for (const lx of [-1.5, 1.5]) {
    for (let k = 0; k < 28; k++) {
      const zNear = dashScroll - k * 8;
      if (zNear > CAM_Z - 1) continue;
      groundStrip(lx - 0.08, lx + 0.08, zNear - 2.5, zNear, '#fff');
    }
  }

  // cross streets: asphalt matches the main road so the junction is seamless;
  // markings stop clear of the intersection box, like real road paint.
  // extends to ±62 so the street reaches the screen edges alongside the
  // wider cityscape, instead of cutting off into bare ground.
  const ST_HALF = 62;
  for (const st of streets) {
    const zb = st.z - 3;
    if (zb > CAM_Z - 1) continue;
    const zf = Math.min(st.z + 3, CAM_Z - 1);
    const alpha = Math.max(0, Math.min(1, (st.z - SPAWN_Z) / 15));
    groundStrip(-ST_HALF, ST_HALF, zb, zf, '#3a3a3a', alpha);
    // stop bars only across the main road
    groundStrip(-ROAD_HALF, ROAD_HALF, zb, zb + 0.3, '#e8e8e8', alpha * 0.85);
    groundStrip(-ROAD_HALF, ROAD_HALF, zf - 0.3, zf, '#e8e8e8', alpha * 0.85);
    // yellow edge lines along the cross street, broken at the main road
    for (const ze of [st.z - 2.7, st.z + 2.55]) {
      if (ze + 0.15 > CAM_Z - 1) continue;
      groundStrip(-ST_HALF, -5.2, ze, ze + 0.15, '#ffcc00', alpha);
      groundStrip(5.2, ST_HALF, ze, ze + 0.15, '#ffcc00', alpha);
    }
    // white center dashes, also broken at the main road
    if (st.z + 0.08 < CAM_Z - 1) {
      for (let dx = -ST_HALF; dx < -5.2; dx += 4) {
        groundStrip(dx, dx + 2.5, st.z - 0.08, st.z + 0.08, '#fff', alpha);
      }
      for (let dx = 6; dx < ST_HALF; dx += 4) {
        groundStrip(dx, dx + 2.5, st.z - 0.08, st.z + 0.08, '#fff', alpha);
      }
    }
  }

  // horizon haze (under the scenery — items handle their own distance fade)
  const haze = ctx.createLinearGradient(0, HORIZON, 0, HORIZON + H * 0.09);
  haze.addColorStop(0, '#87ceeb');
  haze.addColorStop(1, 'rgba(135,206,235,0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, HORIZON, W, H * 0.09);

  // scenery + obstacles + crossing cars + stoplights, far → near, fading in
  // from the haze. Stoplights must be depth-sorted with the buildings —
  // drawing them in the earlier flat ground-markings pass let any building
  // painted afterward cover them regardless of which was actually closer.
  const cars = streets.filter((s) => s.car).map((s) => ({ kind: 'car', z: s.z, car: s.car }));
  const lights = streets.map((s) => ({ kind: 'light', z: s.z, car: s.car }));
  const items = [...scenery, ...obstacles, ...cars, ...lights].sort((a, b) => a.z - b.z);
  for (const it of items) {
    if (it.kind === 'car') {
      drawCar(it.car, it.z, Math.min(1, (it.z - SPAWN_Z) / 15));
    } else if (it.kind === 'light') {
      drawStoplight(it, Math.max(0, Math.min(1, (it.z - SPAWN_Z) / 15)));
    } else if (it.kind) {
      // never draw scenery on top of a cross street
      const zNear = it.z + (it.depth ? 0 : 1);
      const zFar = it.z - (it.depth || 1);
      if (streets.some((st) => zFar < st.z + 4 && zNear > st.z - 4)) continue;
      const alpha = Math.max(0, Math.min(1, (it.z + 215) / 25));
      if (!alpha) continue;
      if (it.kind === 'bldg') drawBuilding(it, alpha);
      else if (it.kind === 'tree') drawTree(it, alpha);
      else drawShrub(it, alpha);
    } else {
      const alpha = Math.min(1, (it.z - SPAWN_Z) / 15);
      if (it.low) drawBarrier(it, alpha);
      else drawSign(it, alpha);
    }
  }

  drawTaxi();
  drawPolice();   // nearer to the camera, so drawn last
}

// ---------- game loop ----------
let last = performance.now();
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  cloudT += dt;

  if (playing) {
    speed = Math.min(MAX_SPEED, speed + SPEED_RAMP * dt);
    distance += speed * dt;
    dashScroll = (dashScroll + speed * dt) % 8;

    // taxi: slide toward lane, jump physics
    taxiX += (LANE_X[lane] - taxiX) * Math.min(1, dt * 12);
    if (taxiY > 0 || vy > 0) {
      vy -= GRAVITY * dt;
      taxiY = Math.max(0, taxiY + vy * dt);
      if (taxiY === 0) vy = 0;
    }

    // police: replay the taxi's lane + jump path after a fixed delay. It's
    // genuinely slower, so the real gap (distance * rate) grows with the run.
    playTime += dt;
    pushHistory();
    const delayed = sampleDelayed();
    policeX = delayed.x;
    policeY = delayed.y;
    policeZ = Math.min(POLICE_Z_VISIBLE_MAX, POLICE_Z_INITIAL + distance * POLICE_GAP_RATE);

    // scroll scenery on its loop
    for (const s of scenery) {
      s.z += speed * dt;
      if (s.z - (s.depth || 0) > CAM_Z + 2) s.z -= SCEN_LOOP;
    }

    // streets scroll like obstacles; their cars drive across the road
    for (let i = streets.length - 1; i >= 0; i--) {
      const st = streets[i];
      st.z += speed * dt;
      if (st.car) st.car.x += st.car.vx * dt;
      if (st.z - 3 > DESPAWN_Z) { streets.splice(i, 1); continue; }
      // crossing cars are jumpable like low obstacles
      if (st.car && Math.abs(st.z) < TAXI_HALF_L + 1.0 &&
          Math.abs(st.car.x - taxiX) < TAXI_HALF_W + CAR_HALF_W - 0.2 &&
          taxiY <= LOW_H) {
        crash();
      }
    }

    if (distance >= nextSpawnAt) {
      spawnNext();
      // reaction window shrinks with distance: ~1.2–2s early → ~0.6–0.9s by 2500m
      const d = Math.min(1, distance / 2500);
      const gap = (1.2 - 0.6 * d) + Math.random() * (0.8 - 0.5 * d);
      nextSpawnAt = distance + speed * gap;
    }
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      o.z += speed * dt;
      if (o.z > DESPAWN_Z) { obstacles.splice(i, 1); continue; }
      // AABB hit test; low obstacles are cleared while airborne above them
      if (Math.abs(o.z) < TAXI_HALF_L + 0.5 &&
          Math.abs(o.x - taxiX) < TAXI_HALF_W + o.halfW - 0.2 &&
          !(o.low && taxiY > LOW_H)) {
        crash();
      }
    }

    hud.childNodes[0].textContent = `${Math.floor(distance)} m`;
  }

  if (crashing) {
    crashT += dt;
    const t = Math.min(1, crashT / CRASH_DURATION);
    const eased = 1 - (1 - t) ** 3;
    policeZ = crashStartZ + (POLICE_Z_INITIAL - crashStartZ) * eased;
    if (t >= 1) {
      crashing = false;
      finalizeGameOver();
    }
  }

  camX = taxiX * 0.4; // slight camera follow for depth feel
  render();
}
requestAnimationFrame(tick);

// ponytail: test hook consumed by test.mjs; inert in normal play
window.__test = {
  get: () => ({
    playing, lane, taxiX, taxiY, vy, speed, distance, nextSpawnAt, best,
    policeX, policeY, policeZ, crashing,
  }),
  set: (p) => {
    if (p.distance !== undefined) distance = p.distance;
    if (p.nextSpawnAt !== undefined) nextSpawnAt = p.nextSpawnAt;
    if (p.speed !== undefined) speed = p.speed;
  },
  obstacles,
  streets,
  spawn: spawnObstacle,
  spawnNext,
};
