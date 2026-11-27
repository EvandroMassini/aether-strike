/**
 * Automated combat QA harness (dev server only).
 * Usage in the browser console with `npm run dev` open:
 *   const qa = await import('/tools/qa-harness.js');
 *   await qa.boot();
 *   await qa.runCombat('veteran', 90, 'fight');   // or 'passive'
 *
 * 'fight'   — a competent pilot bot drives the REAL player input path (stick, gun, lock, missiles)
 * 'passive' — the player flies a gentle level turn and never fights back (tests lethality)
 */
const game = () => window.game;

export async function step(n, dt = 1 / 60) {
  for (let i = 0; i < n; i++) {
    game().frame(dt);
    if (i % 10 === 0) await new Promise((r) => setTimeout(r, 0));
  }
}

export async function boot() {
  const g = game();
  g.renderer.setAnimationLoop(null);
  for (let k = 0; k < 60 && g.state === 'loading'; k++) {
    await step(5);
    await new Promise((r) => setTimeout(r, 150));
  }
}

export async function runCombat(diff, seconds, mode) {
  const g = game();
  g.settings.difficulty = diff;
  g.start();
  g.renderer.setAnimationLoop(null);
  g.player.flight.position.y += 600;
  const p = g.player;
  const V = p.position.constructor;
  const st = { kills: 0, deaths: 0, hitsOnEnemies: 0, hitsOnPlayer: 0, shots: 0, launches: 0 };
  const ev = g.combat.events;
  const oh = ev.onHit, ol = ev.onMissileLaunch;
  ev.onHit = (v, a, s, pos) => {
    if (a === p) st.hitsOnEnemies++;
    if (v === p) st.hitsOnPlayer++;
    oh(v, a, s, pos);
  };
  ev.onMissileLaunch = (m) => {
    if (m.owner === p) st.launches++;
    ol(m);
  };
  const ok = g.onKill.bind(g);
  g.onKill = (v, a) => {
    if (v === p) st.deaths++;
    else if (a === p) st.kills++;
    ok(v, a);
  };
  const orig = Object.getPrototypeOf(p).updateControl.bind(p);
  p.updateControl = (dt, c, combat, enemies, world) => {
    const s = { ...c, pitch: 0, roll: 0, yaw: 0, fire: false, missile: false, flare: false, cycleTarget: false, throttleUp: true, throttleDown: false, boost: false };
    const f = p.flight;
    if (mode === 'fight') {
      const alive = enemies.filter((e) => e.alive);
      if (alive.length) {
        const t = p.target && p.target.alive ? p.target
          : alive.sort((a, b) => a.position.distanceTo(p.position) - b.position.distanceTo(p.position))[0];
        p.target = t;
        const des = (p.lead ? p.lead : t.position).clone().sub(p.position).normalize();
        const agl = p.position.y - world.surfaceAt(p.position.x, p.position.z);
        if (agl < 350) des.y = Math.max(des.y, 0.5);
        const inv = f.quaternion.clone().invert();
        const l = des.clone().applyQuaternion(inv);
        const ahead = -l.z;
        const ang = Math.acos(Math.max(-1, Math.min(1, ahead)));
        let roll, pitch;
        if (ang < 0.1) {
          const lu = new V(0, 1, 0).applyQuaternion(inv);
          roll = Math.atan2(lu.x, lu.y) * 0.5;
          pitch = Math.atan2(l.y, ahead) * 5;
        } else {
          roll = Math.atan2(l.x, l.y) * 2.4;
          pitch = Math.min(1, ang * 2.4) * Math.max(0.15, Math.min(1, 1.4 - Math.abs(Math.atan2(l.x, l.y))));
        }
        const cl = (v) => Math.max(-1, Math.min(1, v));
        s.roll = cl(roll);
        s.pitch = cl(pitch);
        s.yaw = cl(l.x * 3);
        const dist = t.position.distanceTo(p.position);
        s.fire = dist < 1300 && f.forward(new V()).angleTo(des) < 0.05;
        if (s.fire) st.shots++;
        s.missile = p.locked && dist > 500;
        s.boost = dist > 2500;
      }
    } else {
      const fw = f.forward(new V()), r = f.right(new V()), u = f.up(new V());
      const bank = Math.atan2(-r.y, u.y);
      s.throttleUp = false; // cruise at the default 60% throttle
      s.pitch = Math.max(-1, Math.min(1, -fw.y * 3 + 0.3));
      s.roll = Math.max(-1, Math.min(1, (0.5 - bank) * 2));
    }
    return orig(dt, s, combat, enemies, world);
  };
  let t = 0;
  for (; t < seconds && g.state === 'playing'; t += 5) await step(300);
  ev.onHit = oh;
  ev.onMissileLaunch = ol;
  g.onKill = ok;
  delete p.updateControl;
  return `${diff}/${mode}: t=${t}s ${JSON.stringify(st)} wave=${g.wave} hull=${Math.round(p.hull)} state=${g.state}`;
}
