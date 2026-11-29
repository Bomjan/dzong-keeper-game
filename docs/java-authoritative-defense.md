# Java-authoritative tower defense

The console and browser now call the same Java `GameEngine`. The browser selects a
rules profile with its original four curved routes, twelve build pads, tower types,
difficulty levels, and five waves. The console constructor retains the existing
three-wave `(0,0) -> (12,0) -> (12,12)` demo, commands, and economics.
The investigation controllers, weighted room graph, Dijkstra routing, and
`/investigation.html` are preserved.

## Ownership and data structures

Java owns all gameplay state: spawn timing and routes, movement, target selection,
projectiles, damage, deaths, escape losses, gold, prices, upgrades, edits, history,
pause, speed, wave transitions, win/loss, scoring, and leaderboard insertion.

The engine uses the custom Array for towers/enemies, SpawnMinHeap for timed spawns,
EnemyHashTable for projectile targets, SpatialHashGrid for nearby targeting,
CircularQueue for shots, Stack for edit history/wave history, and ScoreAvlTree for
results. Target selection includes the range boundary and breaks ties by enemy ID.
Dead or escaped enemies cannot be hit. Missing/dead projectile targets discard the
shot; rewards and final results are applied once.

`GameView` contains detached records and immutable lists. JavaScript keeps display
objects by server ID, interpolates received positions, draws the existing Three.js
scene or 2D fallback, and sends inputs. It has no gameplay simulation, spatial grid,
spawn timer, damage calculation, local edit stack, or score submission.

## Reconciled browser rules

- The fixed world is 1200×800 units, with the Dzong at `(600,400)`. Java generates
  each curved route's 81 samples and cumulative distances. Both renderers draw
  those samples; the engine moves along the same polyline. Canvas input scales
  screen coordinates to world coordinates; Three.js projects the same world.
- Java chooses two distinct incoming routes per wave. Spawns alternate between
  those two routes every 54 ticks (900 ms at 1x). The first spawn is after 54 ticks.
  The route selection is seeded in Java, making engine tests deterministic.
- Easy/Normal/Hard start with 250/150/100 gold and five lives. Wave enemy count is
  `round((6 + wave * 4) * multiplier)`, with multipliers 1.15/1.5/2. Each enemy has
  `40 + wave * 15` HP, speed `0.5 + wave * 0.1` per tick, and a 15-gold reward.
  Reaching the route endpoint costs one life; zero lives ends the run immediately.
- Archer/Cannon/Mage/Guard cost 50/100/150/75 gold. Their starting ranges are
  130/110/140/120, damage is 20/45/30/15, and firing intervals are 45/90/60/120
  ticks. Shots home on their target at 8 units per tick. Guard warriors retain
  their existing decorative role; the guard tower deals the damage.
- Build/upgrade/sell and undo/redo are preparation actions, including intermissions.
  An active wave, even paused, disallows them. This makes history valid across
  the entire preparation phase. Starting a wave clears both edit stacks.
- Level 3 is the maximum, matching the Java console limit. Browser upgrades cost
  `floor(baseCost * 0.8 * currentLevel)`, apply `floor(damage * 1.2)`, and add five
  range units. Refunds are half the actual build plus upgrade investment, rounded
  down, instead of the old browser formula based only on level. Java supplies
  costs, refund amounts, and availability to the UI.
- A game ends after five completed waves or zero lives. Java scores
  `kills * 10 + completedWaves * 100 + remainingLives * 20`. Results enter the
  session's AVL leaderboard once and remain across resets in that session.

## API and concurrency

`GET /api/defense` creates or reads the cookie-bound session and returns:

```json
{
  "runId": "server-generated UUID",
  "revision": 0,
  "speed": 1,
  "game": {
    "state": {"tick": 0, "gold": 150, "lives": 5, "wave": 0},
    "difficulty": "Normal",
    "maxWave": 5,
    "canUndo": false,
    "canRedo": false,
    "worldWidth": 1200,
    "worldHeight": 800,
    "paths": [], "spots": [], "nextWavePaths": [], "towerTypes": [],
    "towers": [], "enemies": [], "projectiles": [], "warriors": [],
    "waveHistory": [], "leaderboard": []
  }
}
```

The example abbreviates state and geometry. The real response includes complete
renderable geometry and entity records, plus the server's final result when finished.

`POST /api/defense/commands` consumes JSON. Every command must include the latest
`runId` and `revision` from the server. Additional fields by action:

| Action | Required fields |
| --- | --- |
| `reset` | `difficulty`: `Easy`, `Normal`, or `Hard` |
| `build` | `spotId`: 1–12; `type`: `archer`, `cannon`, `mage`, or `guard` |
| `upgrade`, `sell` | `towerId`: existing server ID |
| `undo`, `redo`, `wave` | none |
| `pause` | `paused`: boolean |
| `speed` | `speed`: 1 or 2 |

For example, after reading the session with a cookie jar:

```json
{"runId":"<from GET>","revision":0,"action":"build","spotId":1,"type":"archer"}
```

Successful commands return a fresh snapshot. Invalid actions return 400 without
spending gold or consuming the command revision. Simulation time can still advance
before validation during an active battle. Stale/duplicate commands and commands
from a previous run return 409. The client refreshes before the next action and
never automatically replays a failed or timed-out command.

The controller locks the HTTP session around initialization, clock advancement,
commands, resets, and snapshot creation. Different sessions have separate engines
and score trees; knowing another run ID grants no access. No mutable engine is a
Spring singleton. JSON-only commands, same-origin checks, no CORS opt-in, HttpOnly
SameSite=Lax cookies, cookie-only session tracking, and no-store responses protect
the browser boundary. Session attributes expire after 30 minutes of inactivity.

The request-driven server clock uses monotonic elapsed time at 60 fixed ticks per
second. Repeated requests cannot create elapsed time. Fractional ticks carry across
requests; speed scales simulation ticks, including spawns and cooldowns. Pause and
intermission discard elapsed time. If the client sends no request for more than
five seconds during a wave, the next request pauses the game without catch-up;
Resume starts from that frozen state. There is no browser-supplied tick endpoint
or background worker per player.

## Validation

Run with JDK 27:

```sh
bash mvnw test
node web/js/main.test.cjs
printf 'build 5 3\nundo\nredo\nwave\ntick 60\nscores\nquit\n' | bash scripts/run-console.sh
```

Java tests cover original console and investigation/Dijkstra behavior, all seven
custom data structures, browser rules, curve-coordinate agreement, a real five-wave
victory and defeat, result insertion, immutable snapshots, clock fractions,
pause/resume/speed/disconnection, session isolation, concurrent duplicate commands,
reset leases, invalid bodies, and origin/content-type checks. Node tests cover
server-owned display values, input payloads, scaled picking, stable visual IDs,
request ordering, and uncertain-response recovery.

Browser checks were also run against the live Spring app with real HTTP sessions
in headless Chromium, once with Three.js/WebGL and once with Three.js blocked to
exercise the 2D fallback. Both runs checked build/upgrade/sell, undo/redo, guard
visuals, resize, wave spawning, pause, speed, reconnect, and browser errors.

Camera framing accounts for the fixed world bounds, tower height, viewport aspect
ratio, and HUD margins. With Playwright installed, run
`node scripts/check-portrait-camera.cjs` against a server on port 8081 (or set
`DZONG_GAME_URL`). `DZONG_PLAYWRIGHT_MODULE` can point to an existing Playwright
installation. The check selects all twelve pads at five screen sizes and builds,
upgrades, and sells towers on pads 7 and 12 at 375×812. Screenshots and results are
written to `target/browser-check/portrait-camera/`.

## Deployment limits

No implementation blocker remains for a single running Spring Boot instance.
Playable tower defense requires that instance; GitHub Pages can only host the
visual preview. Keep the existing pinned Three.js CDN reachable for the 3D view;
the 2D renderer works when it is unavailable.

Engines and leaderboards are deliberately in memory and scoped to one HTTP session.
They disappear on session expiration or server restart and are not a global,
account-based leaderboard. Multi-instance deployment needs session affinity or an
explicit shared-state design; persistence and multiplayer are outside this refactor.
The existing investigation mode retains its prior session behavior.
