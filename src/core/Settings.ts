export type Difficulty = 'recruit' | 'veteran' | 'ace';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type GameMode = 'combat' | 'free';

export interface Settings {
  mode: GameMode;
  difficulty: Difficulty;
  infiniteAmmo: boolean;
  quality: Quality;
  seed: string; // number as string or 'random'
  mouseSensitivity: number;
  volume: number;
  invertY: boolean;
  aimAssist: boolean;
  voice: 'pt' | 'en' | 'off';
}

const KEY = 'aether-strike-settings-v1';

export const defaultSettings: Settings = {
  mode: 'combat',
  difficulty: 'veteran',
  infiniteAmmo: false,
  quality: 'high',
  seed: '1337',
  mouseSensitivity: 1,
  volume: 0.8,
  invertY: false,
  aimAssist: true,
  voice: 'pt',
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...defaultSettings };
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export interface QualityProfile {
  pixelRatio: number;
  viewChunks: number; // chunk radius
  bloom: boolean;
  treeDensity: number;
  clouds: number;
  maxParticles: number;
  lodScale: number;
}

export function qualityProfile(q: Quality): QualityProfile {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  switch (q) {
    case 'low':
      return { pixelRatio: Math.min(dpr, 0.85), viewChunks: 5, bloom: false, treeDensity: 0.35, clouds: 40, maxParticles: 3000, lodScale: 0.6 };
    case 'medium':
      return { pixelRatio: Math.min(dpr, 1), viewChunks: 6, bloom: true, treeDensity: 0.6, clouds: 70, maxParticles: 5000, lodScale: 0.8 };
    case 'high':
      return { pixelRatio: Math.min(dpr, 1.5), viewChunks: 8, bloom: true, treeDensity: 1, clouds: 110, maxParticles: 8000, lodScale: 1 };
    case 'ultra':
      return { pixelRatio: dpr, viewChunks: 10, bloom: true, treeDensity: 1.4, clouds: 150, maxParticles: 12000, lodScale: 1.3 };
  }
}
