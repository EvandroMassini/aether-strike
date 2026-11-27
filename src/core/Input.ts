import { clamp } from './math';

export interface ControlState {
  pitch: number; // +1 nose up
  roll: number; // +1 roll right
  yaw: number; // +1 yaw right
  throttleUp: boolean;
  throttleDown: boolean;
  throttleAxis: number | null; // gamepad absolute-ish input
  boost: boolean;
  airbrake: boolean;
  fire: boolean;
  missile: boolean; // edge
  flare: boolean; // edge
  cycleTarget: boolean; // edge
  toggleCamera: boolean; // edge
  radarZoom: boolean; // edge
  pause: boolean; // edge
  lookX: number; // free-look offsets (radians)
  lookY: number;
}

/** Unified keyboard + mouse (virtual joystick) + gamepad input. */
export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private mouseButtons = new Set<number>();
  private mousePressed = new Set<number>();
  private wheel = 0;
  stickX = 0;
  stickY = 0;
  lookX = 0;
  lookY = 0;
  private lookActive = false;
  sensitivity = 1;
  invertY = false;
  pointerLocked = false;
  private gpPrev: boolean[] = [];
  gamepadConnected = false;
  lastDevice: 'mouse' | 'gamepad' = 'mouse';

  readonly state: ControlState = {
    pitch: 0, roll: 0, yaw: 0, throttleUp: false, throttleDown: false, throttleAxis: null,
    boost: false, airbrake: false, fire: false, missile: false, flare: false,
    cycleTarget: false, toggleCamera: false, radarZoom: false, pause: false, lookX: 0, lookY: 0,
  };

  constructor(private canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseButtons.clear();
    });
    canvas.addEventListener('mousedown', (e) => {
      this.mouseButtons.add(e.button);
      this.mousePressed.add(e.button);
      if (e.button === 1) {
        this.lookActive = true;
        e.preventDefault();
      }
      this.lastDevice = 'mouse';
    });
    window.addEventListener('mouseup', (e) => {
      this.mouseButtons.delete(e.button);
      if (e.button === 1) this.lookActive = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => {
      this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      const k = 0.0022 * this.sensitivity;
      if (this.lookActive) {
        this.lookX = clamp(this.lookX - e.movementX * 0.004, -2.6, 2.6);
        this.lookY = clamp(this.lookY - e.movementY * 0.004, -1.2, 1.4);
      } else {
        this.stickX += e.movementX * k;
        this.stickY += e.movementY * k * (this.invertY ? -1 : 1);
        const len = Math.hypot(this.stickX, this.stickY);
        if (len > 1) {
          this.stickX /= len;
          this.stickY /= len;
        }
      }
      this.lastDevice = 'mouse';
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });
    window.addEventListener('gamepadconnected', () => (this.gamepadConnected = true));
    window.addEventListener('gamepaddisconnected', () => (this.gamepadConnected = false));
  }

  requestPointerLock() {
    if (!this.pointerLocked) {
      try {
        const p = (this.canvas as HTMLCanvasElement).requestPointerLock() as unknown;
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  key(code: string) {
    return this.keys.has(code);
  }

  /** Poll and build the control state for this frame. */
  update(dt: number): ControlState {
    const s = this.state;
    const k = (c: string) => this.keys.has(c);
    const p = (c: string) => this.pressed.has(c);

    // Virtual stick recenters smoothly when idle.
    const recenter = Math.exp(-1.4 * dt);
    this.stickX *= recenter;
    this.stickY *= recenter;
    if (!this.lookActive) {
      const lr = Math.exp(-5 * dt);
      this.lookX *= lr;
      this.lookY *= lr;
    }

    let pitch = 0, roll = 0, yaw = 0;
    if (k('ArrowUp')) pitch -= 1;
    if (k('ArrowDown')) pitch += 1;
    if (k('ArrowLeft')) roll -= 1;
    if (k('ArrowRight')) roll += 1;
    if (k('KeyA')) yaw -= 1;
    if (k('KeyD')) yaw += 1;
    // Mouse stick: response curve gives fine control near center.
    const curve = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 1.35);
    pitch += -curve(this.stickY);
    roll += curve(this.stickX);

    // Note: Ctrl is deliberately NOT used (Ctrl+W would close the browser tab).
    s.throttleUp = k('KeyW') || k('ShiftLeft') || k('ShiftRight') || k('KeyR');
    s.throttleDown = k('KeyS') || k('KeyF');
    s.throttleAxis = null;
    s.boost = k('Space') || k('Tab');
    s.airbrake = k('KeyX');
    s.fire = this.mouseButtons.has(0) || k('KeyJ');
    s.missile = this.mousePressed.has(2) || p('KeyK');
    s.flare = p('KeyE');
    s.cycleTarget = p('KeyQ') || this.wheel !== 0;
    s.toggleCamera = p('KeyC');
    s.radarZoom = p('KeyZ');
    s.pause = p('Escape') || p('KeyP');

    // Gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && Array.from(pads).find((g) => g && g.connected);
    if (gp) {
      const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
      const lx = dz(gp.axes[0] ?? 0), ly = dz(gp.axes[1] ?? 0), ry = dz(gp.axes[3] ?? 0);
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      const bv = (i: number) => gp.buttons[i]?.value ?? 0;
      const edge = (i: number) => b(i) && !this.gpPrev[i];
      if (Math.abs(lx) + Math.abs(ly) + Math.abs(ry) > 0 || gp.buttons.some((x) => x.pressed)) this.lastDevice = 'gamepad';
      pitch += ly * (this.invertY ? -1 : 1);
      roll += lx;
      if (b(4)) yaw -= 1;
      if (b(5)) yaw += 1;
      if (ry < -0.2) s.throttleUp = true;
      if (ry > 0.2) s.throttleDown = true;
      if (ry > 0.85) s.airbrake = true;
      if (b(0)) s.boost = true;
      if (bv(7) > 0.3) s.fire = true;
      if (bv(6) > 0.5 && !(this.gpPrev[6])) s.missile = true;
      if (edge(1)) s.flare = true;
      if (edge(3)) s.cycleTarget = true;
      if (edge(8)) s.toggleCamera = true;
      if (edge(12)) s.radarZoom = true;
      if (edge(9)) s.pause = true;
      this.gpPrev = gp.buttons.map((x, i) => (i === 6 ? x.value > 0.5 : x.pressed));
    }

    s.pitch = clamp(pitch, -1, 1);
    s.roll = clamp(roll, -1, 1);
    s.yaw = clamp(yaw, -1, 1);
    s.lookX = this.lookX;
    s.lookY = this.lookY;

    this.pressed.clear();
    this.mousePressed.clear();
    this.wheel = 0;
    return s;
  }

  /** Gamepad force feedback (where supported). */
  rumble(strong: number, weak: number, ms: number) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of Array.from(pads)) {
      const act = (gp as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)?.vibrationActuator;
      if (act?.playEffect) {
        act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
      }
    }
  }

  resetStick() {
    this.stickX = this.stickY = 0;
  }
}
