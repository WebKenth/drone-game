/**
 * InputManager — keyboard, mouse, and pointer-lock state.
 * PERFORMANCE: Single event listener set, no per-frame allocations.
 */

export interface KeyState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  sprint: boolean;
  interact: boolean;
  toggleView: boolean;
  escape: boolean;
  tab: boolean;
  focus: boolean;   // F — focus camera on selected asteroid
  home:  boolean;   // H — return camera home
}

export class InputManager {
  public keys: KeyState = {
    forward: false, backward: false,
    left: false,    right: false,
    up: false,      down: false,
    sprint: false,  interact: false,
    toggleView: false, escape: false, tab: false,
    focus: false, home: false,
  };

  public mouse = { x: 0, y: 0, dx: 0, dy: 0, buttons: 0 };
  public isPointerLocked = false;

  private readonly keyMap: Record<string, keyof KeyState> = {
    KeyW: 'forward',   ArrowUp:    'forward',
    KeyS: 'backward',  ArrowDown:  'backward',
    KeyA: 'left',      ArrowLeft:  'left',
    KeyD: 'right',     ArrowRight: 'right',
    Space: 'up',
    KeyC: 'down',
    ShiftLeft: 'sprint', ShiftRight: 'sprint',
    KeyE: 'interact',
    KeyF: 'focus',
    KeyH: 'home',
    KeyV: 'toggleView',
    Escape: 'escape',
    Tab: 'tab',
  };

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup',   this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup',   this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  requestPointerLock(canvas: HTMLCanvasElement): void {
    canvas.requestPointerLock();
  }

  exitPointerLock(): void {
    document.exitPointerLock();
  }

  // Call at end of each frame to reset delta mouse
  flush(): void {
    this.mouse.dx = 0;
    this.mouse.dy = 0;
  }

  dispose(): void {
    window.removeEventListener('keydown',  this.onKeyDown);
    window.removeEventListener('keyup',    this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup',   this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') e.preventDefault();
    const key = this.keyMap[e.code];
    if (key) this.keys[key] = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const key = this.keyMap[e.code];
    if (key) this.keys[key] = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    if (this.isPointerLocked) {
      this.mouse.dx += e.movementX;
      this.mouse.dy += e.movementY;
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    this.mouse.buttons = e.buttons;
  };

  private onMouseUp = (e: MouseEvent): void => {
    this.mouse.buttons = e.buttons;
  };

  private onPointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement !== null;
  };
}
