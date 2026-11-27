import type { Settings } from '../core/Settings';
import { saveSettings } from '../core/Settings';

type Screen = 'loading' | 'menu' | 'controls' | 'pause' | 'gameover' | 'none';

const $ = (id: string) => document.getElementById(id)!;

/** DOM menu layer: binds the settings widgets and screen transitions. */
export class Menu {
  onStart: () => void = () => {};
  onResume: () => void = () => {};
  onRestart: () => void = () => {};
  onQuit: () => void = () => {};
  onSettingsChange: (s: Settings) => void = () => {};

  constructor(private settings: Settings) {
    document.querySelectorAll<HTMLElement>('.seg').forEach((seg) => {
      const key = seg.dataset.setting as keyof Settings;
      const sync = () => {
        seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
          b.classList.toggle('active', String(this.settings[key]) === b.dataset.value);
        });
      };
      seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
        b.addEventListener('click', () => {
          const v = b.dataset.value!;
          const s = this.settings as unknown as Record<string, unknown>;
          s[key] = v === 'true' ? true : v === 'false' ? false : v;
          sync();
          this.changed();
        });
      });
      sync();
    });
    const sens = $('sens') as HTMLInputElement;
    const vol = $('vol') as HTMLInputElement;
    const inv = $('invertY') as HTMLInputElement;
    const aim = $('aimAssist') as HTMLInputElement;
    sens.value = String(settings.mouseSensitivity);
    vol.value = String(settings.volume);
    inv.checked = settings.invertY;
    aim.checked = settings.aimAssist;
    const labels = () => {
      $('sensVal').textContent = Number(sens.value).toFixed(2);
      $('volVal').textContent = Math.round(Number(vol.value) * 100) + '%';
    };
    labels();
    sens.addEventListener('input', () => {
      settings.mouseSensitivity = Number(sens.value);
      labels();
      this.changed();
    });
    vol.addEventListener('input', () => {
      settings.volume = Number(vol.value);
      labels();
      this.changed();
    });
    inv.addEventListener('change', () => {
      settings.invertY = inv.checked;
      this.changed();
    });
    aim.addEventListener('change', () => {
      settings.aimAssist = aim.checked;
      this.changed();
    });

    $('startBtn').addEventListener('click', () => this.onStart());
    $('controlsBtn').addEventListener('click', () => this.show('controls'));
    $('fullscreenBtn').addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    });
    $('controlsBack').addEventListener('click', () => this.show('menu'));
    $('resumeBtn').addEventListener('click', () => this.onResume());
    $('restartBtn').addEventListener('click', () => this.onRestart());
    $('quitBtn').addEventListener('click', () => this.onQuit());
    $('goRestart').addEventListener('click', () => this.onRestart());
    $('goMenu').addEventListener('click', () => this.onQuit());
  }

  private changed() {
    saveSettings(this.settings);
    this.onSettingsChange(this.settings);
  }

  show(screen: Screen) {
    for (const id of ['loading', 'menu', 'controls', 'pause', 'gameover']) {
      $(id).classList.toggle('visible', id === screen);
    }
  }

  setLoad(p: number) {
    ($('loadbar') as HTMLElement).style.width = `${Math.round(p * 100)}%`;
    $('loadtext').textContent = p < 0.5 ? 'GERANDO PLANETA...' : p < 0.95 ? 'ERGUENDO MONTANHAS...' : 'PRONTO';
  }

  gameOver(stats: { score: number; kills: number; wave: number; time: number }) {
    const m = Math.floor(stats.time / 60);
    const s = Math.floor(stats.time % 60).toString().padStart(2, '0');
    $('goTitle').textContent = 'AERONAVE DESTRUÍDA';
    $('goStats').innerHTML =
      `Pontuação <b>${stats.score}</b><br/>Abates <b>${stats.kills}</b> · Onda <b>${stats.wave}</b><br/>Tempo de missão <b>${m}:${s}</b>`;
    this.show('gameover');
  }
}
