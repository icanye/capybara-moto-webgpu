import type { InputState } from '../types';

export interface TouchInputPayload {
  steer: number;
  throttle: number;
  brake: number;
  nitro: boolean;
  spin360: boolean;
}

/**
 * Unified Desktop Keyboard + Gamepad API (with deadzone filtering) + Mobile Touch input manager.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private readonly edgeActions = {
    toggleCamera: false,
    toggleHud: false,
    togglePause: false,
    spin360: false,
  };
  private prevGamepadButtons: boolean[] = [];

  private touchState: TouchInputPayload = {
    steer: 0,
    throttle: 0,
    brake: 0,
    nitro: false,
    spin360: false,
  };

  private readonly deadzone = 0.15;
  private bound = false;

  public bind(): void {
    if (this.bound || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.bound = true;
  }

  public unbind(): void {
    if (!this.bound || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.bound = false;
  }

  public setTouchInput(partial: Partial<TouchInputPayload>): void {
    this.touchState = { ...this.touchState, ...partial };
  }

  public triggerAction(action: 'toggleCamera' | 'toggleHud' | 'togglePause' | 'spin360'): void {
    this.edgeActions[action] = true;
  }

  public setKeyForTest(code: string, pressed: boolean): void {
    if (pressed) {
      this.keys.add(code);
      if (code === 'KeyC') this.edgeActions.toggleCamera = true;
      if (code === 'KeyH') this.edgeActions.toggleHud = true;
      if (code === 'KeyP') this.edgeActions.togglePause = true;
      if (code === 'KeyE') this.edgeActions.spin360 = true;
    } else {
      this.keys.delete(code);
    }
  }

  public poll(): InputState {
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    let nitro = false;
    let spin360 = this.edgeActions.spin360 || this.touchState.spin360;
    let toggleCamera = this.edgeActions.toggleCamera;
    let toggleHud = this.edgeActions.toggleHud;
    let togglePause = this.edgeActions.togglePause;
    let activeDevice: InputState['activeDevice'] = 'keyboard';

    // 1. Keyboard
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) brake = 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    if (
      this.keys.has('Space') ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight')
    ) {
      nitro = true;
    }

    // 2. Gamepad API with deadzone filtering
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      const pad = pads ? Array.from(pads).find((p) => p && p.connected) : undefined;
      if (pad) {
        const rawX = pad.axes[0] ?? 0;
        const filteredX =
          Math.abs(rawX) > this.deadzone
            ? ((Math.abs(rawX) - this.deadzone) / (1 - this.deadzone)) * Math.sign(rawX)
            : 0;
        const rt = pad.buttons[7]?.value ?? 0;
        const lt = pad.buttons[6]?.value ?? 0;
        const btnA = Boolean(pad.buttons[0]?.pressed);
        const btnB = Boolean(pad.buttons[1]?.pressed);
        const btnX = Boolean(pad.buttons[2]?.pressed);
        const btnY = Boolean(pad.buttons[3]?.pressed);
        const btnSelect = Boolean(pad.buttons[8]?.pressed);
        const btnStart = Boolean(pad.buttons[9]?.pressed);

        const prevB = this.prevGamepadButtons[1] ?? false;
        const prevY = this.prevGamepadButtons[3] ?? false;
        const prevSelect = this.prevGamepadButtons[8] ?? false;
        const prevStart = this.prevGamepadButtons[9] ?? false;

        if (Math.abs(filteredX) > 0.01 || rt > 0.05 || lt > 0.05 || btnA || btnB || btnX) {
          activeDevice = 'gamepad';
        }

        if (rt > throttle) throttle = rt;
        if (lt > brake) brake = lt;
        if (Math.abs(filteredX) > Math.abs(steer)) steer = filteredX;
        if (btnA || btnX) nitro = true;
        if (btnB && !prevB) spin360 = true;
        if (btnY && !prevY) toggleCamera = true;
        if (btnSelect && !prevSelect) toggleHud = true;
        if (btnStart && !prevStart) togglePause = true;

        this.prevGamepadButtons = pad.buttons.map((b) => Boolean(b?.pressed));
      }
    }

    // 3. Touch virtual joystick & buttons
    if (
      Math.abs(this.touchState.steer) > 0.01 ||
      this.touchState.throttle > 0.01 ||
      this.touchState.brake > 0.01 ||
      this.touchState.nitro ||
      this.touchState.spin360
    ) {
      activeDevice = 'touch';
      throttle = Math.max(throttle, this.touchState.throttle);
      brake = Math.max(brake, this.touchState.brake);
      if (Math.abs(this.touchState.steer) > Math.abs(steer)) {
        steer = this.touchState.steer;
      }
      nitro = nitro || this.touchState.nitro;
      spin360 = spin360 || this.touchState.spin360;
    }

    // Clear one-shot edge triggers
    this.edgeActions.toggleCamera = false;
    this.edgeActions.toggleHud = false;
    this.edgeActions.togglePause = false;
    this.edgeActions.spin360 = false;

    const anyManualInput =
      throttle > 0.05 ||
      brake > 0.05 ||
      Math.abs(steer) > 0.05 ||
      nitro ||
      spin360;

    return {
      throttle,
      brake,
      steer: Math.max(-1, Math.min(1, steer)),
      nitro,
      spin360,
      toggleCamera,
      toggleHud,
      togglePause,
      anyManualInput,
      activeDevice,
    };
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    // Ignore typing inside input fields
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (!e.repeat) {
      if (e.code === 'KeyC') this.edgeActions.toggleCamera = true;
      if (e.code === 'KeyH') this.edgeActions.toggleHud = true;
      if (e.code === 'KeyP') this.edgeActions.togglePause = true;
      if (e.code === 'KeyE') this.edgeActions.spin360 = true;
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.keys.clear();
    }
  };
}
