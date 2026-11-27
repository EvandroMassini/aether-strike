import type { Difficulty } from '../core/Settings';
import { DEG } from '../core/math';

export interface DifficultyProfile {
  label: string;
  baseEnemies: number;
  maxEnemies: number;
  reaction: number; // seconds between AI decisions
  aimError: number; // radians
  agility: number;
  missileChance: number; // probability per second when locked
  flareSkill: number; // chance flares decoy the player's missile
  evadeSkill: number; // chance to react to threats
  playerDamageTaken: number;
  enemyHull: number;
  burst: [number, number];
  pause: [number, number];
  clearance: number; // terrain clearance (m)
  leadSkill: number; // 0..1 how well they lead their shots
  scoreMult: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  recruit: {
    label: 'RECRUTA', baseEnemies: 2, maxEnemies: 5, reaction: 0.9, aimError: 1.8 * DEG, agility: 0.72,
    missileChance: 0.08, flareSkill: 0.25, evadeSkill: 0.25, playerDamageTaken: 0.6, enemyHull: 0.8,
    burst: [0.35, 0.6], pause: [1.0, 1.8], clearance: 190, leadSkill: 0.65, scoreMult: 1,
  },
  veteran: {
    label: 'VETERANO', baseEnemies: 3, maxEnemies: 7, reaction: 0.45, aimError: 1.0 * DEG, agility: 0.92,
    missileChance: 0.22, flareSkill: 0.55, evadeSkill: 0.55, playerDamageTaken: 1.0, enemyHull: 1.0,
    burst: [0.4, 0.8], pause: [0.6, 1.4], clearance: 140, leadSkill: 0.8, scoreMult: 1.5,
  },
  ace: {
    label: 'ÁS', baseEnemies: 4, maxEnemies: 9, reaction: 0.18, aimError: 0.35 * DEG, agility: 1.1,
    missileChance: 0.45, flareSkill: 0.85, evadeSkill: 0.85, playerDamageTaken: 1.3, enemyHull: 1.25,
    burst: [0.6, 1.1], pause: [0.3, 0.8], clearance: 100, leadSkill: 1.0, scoreMult: 2.2,
  },
};
