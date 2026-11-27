import * as THREE from 'three';
import { Ship } from './Ship';
import { SERAPH_PARAMS, type FlightParams } from './FlightModel';
import { EnemyAI, type AIWeapons } from '../ai/EnemyAI';
import type { DifficultyProfile } from '../ai/Difficulty';

export type EnemyType = 'wraith' | 'talon' | 'warden';

interface EnemyDef {
  name: string;
  params: Partial<FlightParams>;
  hull: number;
  shield: number;
  weapons: AIWeapons;
  missiles: number;
  score: number;
}

export const ENEMY_DEFS: Record<EnemyType, EnemyDef> = {
  wraith: {
    name: 'WRAITH', hull: 55, shield: 25, missiles: 0, score: 100,
    params: { maxSpeed: 360, boostSpeed: 520, pitchRate: 1.7, rollRate: 3.5 },
    weapons: { gunDamage: 3.2, gunInterval: 0.1, missiles: false, missileSpeed: 0, missileTurn: 0, missileDamage: 0 },
  },
  talon: {
    name: 'TALON', hull: 85, shield: 40, missiles: 4, score: 150,
    params: { maxSpeed: 350, boostSpeed: 500, pitchRate: 1.5, rollRate: 3.0 },
    weapons: { gunDamage: 3.6, gunInterval: 0.11, missiles: true, missileSpeed: 600, missileTurn: 2.3, missileDamage: 32 },
  },
  warden: {
    name: 'WARDEN', hull: 170, shield: 80, missiles: 8, score: 300,
    params: { maxSpeed: 320, boostSpeed: 460, pitchRate: 1.2, rollRate: 2.2 },
    weapons: { gunDamage: 4.5, gunInterval: 0.09, missiles: true, missileSpeed: 640, missileTurn: 2.5, missileDamage: 40 },
  },
};

export class Enemy extends Ship {
  readonly ai: EnemyAI;
  readonly def: EnemyDef;

  constructor(scene: THREE.Scene, readonly type: EnemyType, diff: DifficultyProfile) {
    const def = ENEMY_DEFS[type];
    super(
      scene, type, 'enemy', { ...SERAPH_PARAMS, ...def.params },
      { hull: def.hull * diff.enemyHull, shield: def.shield * diff.enemyHull, shieldRegen: 6, ammo: 99999, missiles: def.missiles, flares: 12 },
      def.name,
    );
    this.def = def;
    this.flight.agility = diff.agility;
    this.flareSkill = diff.flareSkill;
    const w = { ...def.weapons };
    w.gunDamage *= diff.playerDamageTaken;
    w.missileDamage *= diff.playerDamageTaken;
    this.ai = new EnemyAI(this, diff, w);
    // Gameplay readability: enemies are rendered slightly larger than life.
    const k = 1.35;
    this.model.root.scale.setScalar(k);
    this.model.radius *= k;
    for (const arr of [this.model.muzzles, this.model.nozzles, this.model.wingtips]) for (const v of arr) v.multiplyScalar(k);
  }
}
