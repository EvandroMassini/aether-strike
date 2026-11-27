import './style.css';
import { Game } from './core/Game';
import { Menu } from './ui/Menu';
import { loadSettings, saveSettings } from './core/Settings';

/**
 * AETHER STRIKE — entry point.
 * World-affecting settings (quality, map seed) are applied at boot; changing them
 * in the menu reloads the page and auto-starts the mission.
 */
const settings = loadSettings();
const bootQuality = settings.quality;
const bootSeed = settings.seed;
const menu = new Menu(settings);

let game: Game;
try {
  game = new Game(settings, {
    onStateChange: (s) => {
      if (s === 'menu') menu.show('menu');
      else if (s === 'paused') menu.show('pause');
      else if (s === 'playing' || s === 'dead') menu.show('none');
      document.getElementById('clickToFly')?.classList.add('hidden');
    },
    onGameOver: (stats) => menu.gameOver(stats),
    onLoadProgress: (p) => menu.setLoad(p),
  });
} catch (err) {
  document.getElementById('loadtext')!.textContent = 'ERRO: WebGL2 indisponível — ' + String(err);
  throw err;
}

const autostart = sessionStorage.getItem('aether-autostart') === '1';
sessionStorage.removeItem('aether-autostart');

menu.onSettingsChange = (s) => game.applySettings(s);
menu.onStart = () => {
  if (settings.quality !== bootQuality || settings.seed !== bootSeed) {
    saveSettings(settings);
    sessionStorage.setItem('aether-autostart', '1');
    location.reload();
    return;
  }
  menu.show('none');
  game.start();
};
menu.onResume = () => game.resume();
menu.onRestart = () => {
  menu.show('none');
  game.start();
};
menu.onQuit = () => game.toMenu();

if (autostart) {
  const wait = setInterval(() => {
    if (game.state === 'menu') {
      clearInterval(wait);
      menu.onStart();
    }
  }, 100);
}

// Debug / QA hooks (dev only)
if (import.meta.env.DEV) {
  const w = window as unknown as Record<string, unknown>;
  w.game = game;
  w.snap = async (name = 'snap') => {
    const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
    const hud = document.getElementById('hud') as HTMLCanvasElement;
    game.post.render(0.016);
    const c = document.createElement('canvas');
    c.width = glCanvas.width;
    c.height = glCanvas.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(glCanvas, 0, 0);
    ctx.drawImage(hud, 0, 0, c.width, c.height);
    await fetch('/__snap?name=' + name, { method: 'POST', body: c.toDataURL('image/jpeg', 0.85) });
    return 'saved';
  };
}
