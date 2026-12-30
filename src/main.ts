import './ui/style.css';
import { BALANCE, TPS } from './core/data';
import { Game } from './core/game';
import { deserialize, loadFromStorage, SAVE_KEY, saveToStorage } from './core/save';
import type { SaveData } from './core/save';
import { Input } from './input/input';
import { BigMap } from './render/bigmap';
import { Minimap } from './render/minimap';
import { Renderer } from './render/renderer';
import { Hud } from './ui/hud';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;

let game: Game = Game.create();
let saved: SaveData | null = null;
let restoredCamera: { x: number; y: number; zoom: number } | undefined;
let offlineTicks = 0;
let loadFailed = false;
try {
  saved = loadFromStorage(localStorage);
  if (saved) {
    game = deserialize(saved);
    restoredCamera = saved.camera;
    const away = (Date.now() - saved.savedAt) / 1000;
    offlineTicks = Math.floor(Math.min(Math.max(away, 0), BALANCE.maxOfflineSeconds) * TPS);
  }
} catch (err) {
  // Keep the unreadable save so the next autosave can't destroy the player's progress.
  console.error('Failed to load save, starting fresh', err);
  saved = null;
  loadFailed = true;
  try {
    localStorage.setItem(`${SAVE_KEY}.backup-${Date.now()}`, localStorage.getItem(SAVE_KEY) ?? '');
  } catch {
    // Out of quota: nothing more we can do.
  }
}

const renderer = new Renderer(canvas, () => game);
const defaultZoom = () => Math.max(22, Math.min(40, Math.min(renderer.camera.w, renderer.camera.h) / 17));
renderer.camera.setZoom(defaultZoom());
if (restoredCamera) {
  renderer.camera.x = restoredCamera.x;
  renderer.camera.y = restoredCamera.y;
  renderer.camera.setZoom(restoredCamera.zoom);
}

function save() {
  try {
    const c = renderer.camera;
    saveToStorage(localStorage, game, { x: c.x, y: c.y, zoom: c.zoom });
  } catch (err) {
    console.error('Save failed', err);
    hud.toast('⚠️ 保存失败：存储空间不足或被系统限制');
  }
}

const hud = new Hud(hudRoot, () => game, {
  save,
  focus(x: number, y: number) {
    renderer.camera.x = x;
    renderer.camera.y = y;
  },
  openMap() {
    bigmap.open();
  },
  newGame() {
    localStorage.removeItem(SAVE_KEY);
    game = Game.create();
    renderer.camera.x = 0;
    renderer.camera.y = 0;
    renderer.camera.setZoom(defaultZoom());
    hud.closePanel();
    hud.setTool({ kind: 'hand' });
    save();
  },
});

new Input(canvas, renderer.camera, hud.handlers);
const minimap = new Minimap(hud.minimapCanvas, () => game, renderer.camera);
let lastMinimap = 0;
let lastBigmap = 0;
const bigmap = new BigMap(hudRoot, () => game, renderer.camera, {
  toggleMinimap: () => hud.toggleMinimap(),
  minimapOn: () => hud.showMinimap,
});

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).pf = { get game() { return game; }, renderer, hud };
}

window.addEventListener('resize', () => renderer.resize());
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 200));

// iOS suspends the page (and requestAnimationFrame) in the background without reloading it,
// so catch up the time spent away when the app becomes visible again.
let hiddenAt = 0;
let catchingUp = false;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    save();
    return;
  }
  if (!hiddenAt || catchingUp) return;
  const away = (Date.now() - hiddenAt) / 1000;
  hiddenAt = 0;
  if (away < 2) return;
  catchUp(Math.floor(Math.min(away, BALANCE.maxOfflineSeconds) * TPS), () => {
    last = performance.now();
    acc = 0;
  });
});
window.addEventListener('pagehide', save);
setInterval(save, 30_000);

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
    hud.toast(game.undo());
    return;
  }
  if (e.key === 'r' || e.key === 'R') hud.rotateTool();
  else if (e.key === 'Escape' || e.key === 'q') {
    bigmap.close();
    hud.setTool({ kind: 'hand' });
    hud.closePanel();
  } else if (e.key === 'm' || e.key === 'M') {
    if (bigmap.isOpen) bigmap.close();
    else bigmap.open();
  } else if (e.key === 'x' || e.key === 'Delete') hud.setTool({ kind: 'delete' });
  else if (/^[1-6]$/.test(e.key)) {
    const types = ['belt', 'inserter', 'burner-drill', 'furnace', 'chest', 'assembler'] as const;
    hud.setTool({ kind: 'build', type: types[Number(e.key) - 1] });
  }
});

/** Fast-forward the simulation for time spent away, in slices so the UI stays responsive. */
function catchUp(ticks: number, done: () => void) {
  if (ticks <= 0) return done();
  catchingUp = true;
  const overlay = document.createElement('div');
  overlay.className = 'catchup';
  document.body.appendChild(overlay);
  const total = ticks;
  const before = { ...game.produced };
  const step = () => {
    const end = performance.now() + 30;
    while (ticks > 0 && performance.now() < end) {
      game.update();
      ticks--;
    }
    overlay.textContent = `离线期间工厂仍在运转… ${Math.round((1 - ticks / total) * 100)}%`;
    if (ticks > 0) return void setTimeout(step, 0);
    overlay.remove();
    catchingUp = false;
    const gained = Object.entries(game.produced)
      .map(([id, n]) => [id, n - (before[id] ?? 0)] as const)
      .filter(([, n]) => n > 0);
    const secs = Math.round(total / TPS);
    const away = secs >= 60 ? `${Math.round(secs / 60)} 分钟` : `${secs} 秒`;
    if (gained.length) hud.toast(`离开了 ${away}，工厂生产了 ${gained.reduce((s, [, n]) => s + n, 0)} 个物品`);
    done();
  };
  step();
}

let last = performance.now();
let acc = 0;
let lastExplore = 0;
const STEP = 1000 / TPS;
function frame(now: number) {
  acc += Math.min(now - last, 250);
  last = now;
  let n = 0;
  while (!catchingUp && acc >= STEP && n < 8) {
    game.update();
    acc -= STEP;
    n++;
  }
  if (n === 8 || catchingUp) acc = 0;
  // The view is the player's eyes: looking at the fog edge slowly explores it.
  if (!catchingUp && now - lastExplore > 400) {
    lastExplore = now;
    const c = renderer.camera;
    const [x0, y0] = c.toWorld(0, 0);
    const [x1, y1] = c.toWorld(c.w, c.h);
    game.explore(Math.floor(x0), Math.floor(y0), Math.floor(x1), Math.floor(y1));
  }
  renderer.draw(hud.overlay);
  hud.frame(now);
  if (hud.showMinimap && now - lastMinimap > 400) {
    lastMinimap = now;
    minimap.draw();
  }
  if (bigmap.isOpen && now - lastBigmap > 1000) {
    lastBigmap = now;
    bigmap.draw();
  }
  requestAnimationFrame(frame);
}

catchUp(offlineTicks, () => {
  if (loadFailed) hud.toast('⚠️ 存档读取失败，已备份旧存档并开始新游戏');
  else if (!saved) hud.toast('欢迎！先点击右下方的石头矿手动采集，或打开 🎒 背包看看');
  last = performance.now();
  requestAnimationFrame(frame);
});

if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW registration failed', err));
}
