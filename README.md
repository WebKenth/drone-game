# Asteroid Carrier — Project README

> **For the next LLM agent:** This file is the authoritative map of the codebase. Read it before touching anything. Every section is deliberate. When in doubt, read the source file's JSDoc comment first.

---

## What This Is

A single-player, browser-only 3D incremental mining game built with **Three.js r168** and **TypeScript 5 strict**. No backend. No build target other than the browser. The player commands an *Uraga-class carrier* floating in an asteroid belt and manages a fleet of mining drones from a top-down tactical bridge view.

**Core loop:**
1. Select an asteroid (left-click)
2. Launch a drone (E key)
3. Drone taxis on carrier deck → flies out on a Bézier curve → orbits and mines → returns → unloads raw ore
4. Refinery converts `rawOre` → `goop` on a tick
5. Spend `goop` in the Upgrade Panel (Tab) to fabricate more drones or upgrade stats
6. Repeat

---

## Tech Stack

| Concern | Choice |
|---|---|
| Renderer | Three.js r168 — WebGL only |
| Physics | cannon-es 0.20 — dormant/stub, not yet wired to gameplay |
| Audio | Howler 2.2 — placeholder, not yet wired |
| Bundler | Vite 5 |
| Language | TypeScript 5.4 strict |
| Module aliases | `@/` → `src/` (configured in both `tsconfig.json` and `vite.config.ts`) |

Run locally:

```bash
npm install
npm run dev          # Vite dev server, hot reload
npm run type-check   # tsc --noEmit, no emit
npm run build        # tsc + vite build
```

---

## Entry Points

| File | Role |
|---|---|
| `index.html` | Single HTML page, mounts `#game-canvas` and `#ui-root` |
| `src/main.ts` | `bootstrap()` — creates `Game`, wires panels, exposes `window.game` for debugging |
| `src/core/Game.ts` | **The hub.** Owns all systems, entities, cameras, the loop |
| `src/config.ts` | All tunable numbers (speeds, costs, counts) — **edit here, not inline** |
| `src/constants.ts` | Immutable string enums and geometry constants — carrier shape lives here |

---

## Directory Structure

```
src/
├── main.ts                  Entry, bootstrap
├── config.ts                Runtime tuning knobs
├── constants.ts             Enums, CARRIER geometry, resource labels
│
├── core/
│   ├── Game.ts              Orchestrator — owns everything
│   ├── GameLoop.ts          requestAnimationFrame wrapper, fixed-step physics
│   ├── SceneManager.ts      Three.js renderer + scene + named cameras map
│   ├── PhysicsWorld.ts      cannon-es world wrapper (stub — not wired to gameplay)
│   ├── InputManager.ts      Keyboard/mouse state (no polling — event-driven booleans)
│   ├── AssetLoader.ts       GLB/texture loader, falls back to procedural on 404
│   └── EventSystem.ts       Typed pub/sub bus — `globalEvents` is the singleton
│
├── entities/
│   ├── Entity.ts            Base class — id, mesh (THREE.Group), alive flag
│   ├── Drone.ts             ⭐ Primary entity — state machine + Bézier flight + mining
│   ├── Asteroid.ts          Interactive selectable asteroid — procedural deform mesh
│   ├── Ship.ts              Carrier mesh builder (Uraga flat-deck geometry)
│   ├── Station.ts           Interior station interactable (dormant — interior removed)
│   ├── Player.ts            First-person capsule (dormant — interior removed)
│   └── CargoBox.ts          Physics prop (dormant)
│
├── modes/
│   ├── CommandMode.ts       ⭐ The only active mode — camera, HUD, targeting, drone follow
│   ├── InteriorMode.ts      First-person interior (dormant, not entered on startup)
│   └── ModeSwitcher.ts      Transition helper (crossfade, camera swap)
│
├── systems/
│   ├── DroneFleetManager.ts ⭐ Runway queues, launch, buy/add drones, auto-assign
│   ├── UpgradeSystem.ts     Upgrade tree definitions + purchase gating
│   ├── ResourceSystem.ts    Additive resource store — rawOre, goop, energy
│   ├── RefinerySystem.ts    Ticked rawOre → goop converter
│   ├── FabricationSystem.ts Timed queue for fabrication jobs
│   └── AISpeechSystem.ts    AI crew speech lines (placeholder)
│
├── ui/
│   ├── HUD.ts               Resource bar (hidden in command mode — CommandMode has its own HUD)
│   ├── CommandMode.ts       ← HUD lives INSIDE CommandMode as injected DOM, not here
│   ├── UpgradePanel.ts      Full-screen upgrade modal (Tab to open/close)
│   ├── CaptainLog.ts        Scrolling event journal (L key to toggle)
│   ├── FabricationMenu.ts   Fabrication queue panel
│   └── NotificationSystem.ts Toast notification overlay
│
├── types/
│   └── System.ts            Interfaces: System, UpgradeDefinition, SaveData
│
└── utils/
    ├── ProceduralAsteroid.ts Background asteroid belt — InstancedMesh, single draw call
    ├── MathUtils.ts          noise2d, lerp helpers
    ├── SaveManager.ts        localStorage JSON save/load
    └── SteeringBehaviors.ts  Seek/arrive/avoid (unused — future AI)
```

---

## Key Systems in Detail

### `src/core/Game.ts` — The Hub

All public fields are the systems. Instantiation order matters:

```typescript
this.resources   = new ResourceSystem();
this.upgrades    = new UpgradeSystem(this.resources);
this.refinery    = new RefinerySystem(this.resources);
this.fabrication = new FabricationSystem(this.resources, this.upgrades);
// ... then drones, HUD, commandMode
```

**Critical:** `this.commandMode.enter()` is called during `init()`. Immediately after, `this.resources.add('goop', 500)` gives debug starting resources. Remove that line for production.

Systems are registered in `this.systems[]` and ticked each frame via `update(delta, elapsed)`.

---

### `src/modes/CommandMode.ts` — Everything Visible (~800 lines)

This is the largest file and the most active. It owns:

- **Camera** (`THREE.PerspectiveCamera`, stored in `SceneManager.cameras['command']`)
- **Orbit controls** — right-click drag (no pointer-lock), scroll zoom
- **Pivot system** — smooth lerp from `pivot` → `targetPivot`, F key focuses asteroid, H goes home
- **Drone follow** — `followedDrone` / `followedDroneIndex`, camera locks to drone position
- **Asteroid spawning** — `spawnAsteroidField()` creates the interactive asteroids
- **Full HUD DOM** — injected via `buildCommandHUD()`, updated by `updateFleetHUD()` each frame
- **Raycaster** — left-click → asteroid targeting via mesh intersection

**Camera priority order in `update()`:**
1. If `followedDrone` is set and drone is still flying → lock `targetPivot` to `drone.mesh.position`
2. If drone docks → call `stopFollowingDrone()` auto-release
3. Else if `focusMode === 'asteroid'` → track focused asteroid
4. Else → carrier origin (0, 0, 0)

`syncCamera()` computes final camera position as:
```
camera.position = pivot + (orbit sphere in polar coords)
camera.lookAt(pivot)
```

**Input handled directly in CommandMode** (not via InputManager booleans):
- `mousemove` → orbit drag, NDC update
- `mousedown/up` → right-click drag, left-click select
- `wheel` → zoom
- `keydown` → Tab (upgrade panel), F (focus), H (home), E (launch), L key is handled by CaptainLog directly

**Fleet HUD badges** (`#cmd-fleet` element):
- Rebuilt from DOM when drone count changes, updated in-place each frame
- Click → `followDrone(drone, i)` → camera follows that drone
- Click same badge again → `stopFollowingDrone()`
- CSS class `.followed` = gold border, `◉` prefix in name
- `pointer-events: all` is set on `#cmd-fleet` explicitly (HUD overlays default to `pointer-events: none`)

---

### `src/entities/Drone.ts` — State Machine (~346 lines)

**States:**
```
DOCKED → QUEUED → TAXIING → FLYING_OUT → MINING → RETURNING → LANDING → UNLOADING → QUEUED
```

**Key fields:**
- `miningOrbitAng` — persistent angle accumulator. **Never reset it.** It was a bug that resetting it caused a 20% orbit snap.
- `miningTimer` — uses `-= 1` (not `= 0`) to track ore ticks precisely, avoids accumulation drift
- `stats: DroneStats` — `{ speed, miningRate, capacity }` — upgraded in-place by `DroneFleetManager.upgradeAll()`
- `mesh` — a `THREE.Group` containing body, wings, engine pod meshes + `engineLight` PointLight + `laserLine` Line + `smokePoints` Points

**Bézier flight:** Both outbound and return paths are `THREE.CubicBezierCurve3`. `curveSpeed()` arc-length-parameterises them so `speed` stat has a real physical meaning regardless of path length.

**Mining:** Drone orbits the asteroid at a fixed radius using `miningOrbitAng`. Ore is deposited to `oreAmount` each second. When `oreAmount >= capacity`, the drone returns.

---

### `src/systems/DroneFleetManager.ts`

Two runways (index 0 = left, index 1 = right), each a `Drone[]` queue. Queue positions update after any change.

**Two spawn methods — do not confuse them:**
- `buyDrone()` — spends 150 goop itself, then calls `addDrone()`
- `addDrone()` — free spawn, called by `UpgradeSystem.purchase()` which already deducted the cost

`upgradeAll(stat, multiplier)` multiplies that stat on every live drone. Called by upgrade `onPurchase` callbacks.

`allDrones` is a private field but `CommandMode` accesses it via cast:
```typescript
const allDrones = (this.game.drones as unknown as { allDrones: Drone[] }).allDrones;
```
If this becomes a maintenance burden, add a public getter.

---

### `src/systems/UpgradeSystem.ts`

All four upgrades are **repeatable** — `onPurchase` immediately calls `this.purchased.delete(id)` so the upgrade re-appears after purchase.

| ID | Cost | Effect |
|---|---|---|
| `fabricate_drone` | 150 goop | Spawns one drone via `addDrone()` |
| `mining_laser_upgrade` | 500 goop | `upgradeAll('miningRate', 1.1)` × all drones |
| `flight_speed_upgrade` | 400 goop | `upgradeAll('speed', 1.2)` × all drones |
| `cargo_capacity_upgrade` | 600 goop | `upgradeAll('capacity', 1.25)` × all drones |

`UpgradeSystem` is initialized with only `resources` in its constructor but `purchase(id, game)` takes the full `Game` instance so `onPurchase` callbacks have access to everything.

---

### `src/constants.ts` — CARRIER geometry

All Uraga carrier spatial constants live here. If you edit the carrier mesh, update these to match:

```typescript
CARRIER.RUNWAY_L_X / R_X   // ±5 — left/right runway X positions
CARRIER.RUNWAY_L_Y          // 6.4 — top of flight deck
CARRIER.BOW_Z               // -50 — drone launch point
CARRIER.STERN_Z             // +50 — drone return/landing point
CARRIER.HANGAR_Y            // 4   — hangar entry height
CARRIER.SLOT_Z_START        // 42  — first queue slot Z
CARRIER.SLOT_Z_SPACING      // 8   — spacing between slots
```

---

### `src/config.ts` — Tuning Knobs

**Change gameplay numbers here, not inline in entity code.** All values are `as const`.

Important ones:
- `droneBaseSpeed: 55` — flight speed in units/sec
- `droneBaseMiningRate: 10` — rawOre/sec
- `droneBaseCapacity: 100` — max rawOre per trip
- `refineryConversionRate: 0.5` — 1 rawOre = 0.5 goop
- `hudUpdateInterval: 0.25` — fleet HUD refresh rate in seconds

---

### `src/core/EventSystem.ts` — globalEvents

Typed pub/sub singleton. All cross-system communication goes through this. Do not import system classes into other systems directly if an event can carry the data instead.

Key events:
- `drone:launched` `{ droneId }`
- `drone:returned` `{ droneId, ore }` — triggers ore deposit in `DroneFleetManager`
- `drone:docked` `{ droneId }`
- `resource:changed` `{ resource, value, delta }`
- `upgrade:purchased` `{ upgradeId }` — refreshes `UpgradePanel` if open
- `asteroid:depleted` `{ asteroidId }`
- `mode:switch` `{ to }` — switches HUD visibility

---

### `src/ui/UpgradePanel.ts`

Opens on `Tab` from `CommandMode`. Uses `e.stopImmediatePropagation()` on the Tab keydown inside the panel so `InputManager` doesn't record a `tab: true` state simultaneously — this prevents the panel from immediately re-closing.

`CommandMode` only calls `panel.open()` (not `toggle()`) when the panel isn't already visible. The panel closes itself on Tab internally.

---

### `src/ui/CaptainLog.ts`

Toggled with **L key** (not Tab — Tab is the upgrade panel). Scrolling event journal. Subscribes to `globalEvents` to auto-log drone and resource events.

---

## Camera System

All cameras are stored in `SceneManager.cameras` as a `Record<string, THREE.Camera>`. The active camera is swapped by `ModeSwitcher`. Currently only `cameras['command']` is active — interior mode is dormant.

The command camera is a **polar-orbit camera** around a moving pivot:

```
camera.position = pivot + Vector3(
  cos(pitch) * sin(angle) * radius,
  sin(pitch)              * radius,
  cos(pitch) * cos(angle) * radius
)
camera.lookAt(pivot)
```

The pivot smoothly lerps toward `targetPivot` at `Math.min(1, delta * 5)` so focus transitions are always smooth.

---

## Known Dormant / Stub Code

These exist but are not wired into gameplay:

- `InteriorMode.ts` — first-person interior, never entered on startup; `Game.ts` calls `commandMode.enter()` directly
- `Player.ts` — first-person capsule controller, not spawned
- `PhysicsWorld.ts` — cannon-es world exists, not simulated against anything visible
- `AISpeechSystem.ts` — placeholder speech lines, not triggered
- `SteeringBehaviors.ts` — seek/arrive/avoid, no AI agents use it
- `CargoBox.ts` — physics prop, not spawned
- `Station.ts` — interior interactable, not spawned

---

## Things Left To Do (as of last session)

The todo list in `.vscode` or the conversation summary has the full backlog. Broad items remaining:

- [ ] Better asteroid visuals (glow, emission on targeted asteroid, depletion visual)
- [ ] Drone laser + smoke particles during mining (mesh exists, needs animation)
- [ ] Uraga carrier mesh — currently built from Three.js primitives in `Ship.ts`, replace with loaded GLB when model is ready
- [ ] AISpeech wiring — trigger lines on drone events
- [ ] Save/load wiring — `SaveManager` serializes but is not called on a timer or page unload yet
- [ ] Captain's Log auto-entries — only manual `.log()` calls right now
- [ ] Remove `this.resources.add('goop', 500)` debug line in `Game.ts` before shipping

---

## Common Gotchas for Future Agents

1. **`allDrones` is private** in `DroneFleetManager`. `CommandMode` accesses it with an `as unknown as` cast. If you need it publicly, add `get allDrones()`.

2. **`addDrone()` vs `buyDrone()`** — `addDrone()` is free, `buyDrone()` spends goop. Never call `buyDrone()` from `UpgradeSystem` — double-spend bug.

3. **`miningOrbitAng` must never be reset to 0 mid-flight.** It accumulates across the entire drone lifetime. Resetting it causes the drone to snap back to its start angle.

4. **`pointer-events: none`** is the default on HUD overlays. The fleet badge container `#cmd-fleet` explicitly sets `pointer-events: all` in the injected `<style>` block inside `buildCommandHUD()`. If clicks stop working on badges, check that rule.

5. **Tab key conflict** — `InputManager` records `Tab: 'tab'`, `UpgradePanel` intercepts Tab with `stopImmediatePropagation()`, `CaptainLog` uses L key. Do not change any of these without updating all three.

6. **F key logic:** F focuses a different asteroid if one is targeted, toggles back home if the same asteroid is already focused, goes home if nothing is targeted. H always goes home unconditionally and also clears drone follow.

7. **`UpgradeSystem.purchase(id, game)`** — needs the full `Game` reference. It's passed at call time, not in the constructor, because `Game` isn't fully initialized when `UpgradeSystem` is constructed.

8. **Carrier geometry** — `CARRIER` constants in `constants.ts` and the actual Three.js geometry in `Ship.ts` must stay in sync. The numbers describe the Uraga flat-deck (100 units long, deck at Y≈5.7).

9. **HUD lives in CommandMode** — `HUD.ts` (the class) hides itself when in command mode. The actual command-mode resource readout and fleet badges are DOM built inside `CommandMode.buildCommandHUD()` / `updateFleetHUD()`. Don't look for fleet badges in `HUD.ts`.

10. **`window.game`** is exposed for debugging. Open the browser console and call `game.resources.add('goop', 9999)` etc.
