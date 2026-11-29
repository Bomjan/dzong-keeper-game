# The Last Dzong Keeper

A browser tower-defense game and a Spring Boot investigation mode built with Java and JavaScript.

## Console DSA demo (mid-review)

Run `bash scripts/run-console.sh` with JDK 27, or run the `ConsoleGame` main class
in your IDE. This standalone tower-defense demo uses a custom array, enemy hash
table, spawn min-heap, AVL leaderboard, circular queue, linked stack, and spatial hash grid.
It does not need the API or frontend.
See [demo commands, rules, and DSA explanations](docs/dsa-implementation-plan.md).

In the console, `undo` and `redo` reverse or reapply tower builds, upgrades,
and sales between waves. History clears when a wave starts or a simulation tick advances.

## Run the web application

Requires JDK 27. Run `./mvnw spring-boot:run` (Windows: `.\mvnw.cmd spring-boot:run`), then open [localhost:8080](http://localhost:8080/).

The game runs in memory and resets when the server restarts. GitHub Pages shows a static preview only.

The browser tower-defense game uses a Three.js battlefield with 3D paths,
the Dzong, towers, enemies, shots, and clickable build pads. The existing 2D
canvas remains a fallback if Three.js or WebGL cannot load. Three.js is loaded
from a pinned CDN module, so the 3D view needs internet access. The game has
Undo and Redo buttons in the gameplay HUD.
The dzong and terrain use local textures and are based on [documented Bhutanese
architecture references](docs/visual-references.md).
They reverse tower builds, upgrades, and sales during preparation and between
waves. Its targeting uses a 100-pixel spatial grid, rebuilt from current enemy
positions each frame. The Java console game remains a separate implementation.
Run `node web/js/main.test.cjs` to check the browser edit history and targeting.

The corner battle map shows all four approaches, the two active entry lanes,
live enemies, and all twelve numbered build pads. Select a pad in either view
to build, upgrade, or sell; a selected tower's range appears in both views.
The map can be enlarged or collapsed, and pads support Enter/Space selection.
Obscured selections fade the Dzong in 3D. Both renderers and the minimap use the
same fixed playfield, so resizing does not change enemy progress or tower positions.
All four roads have equal travel lengths on a square battlefield, with three
equally spaced defensive positions per approach. Camera framing fits the road entrances.
If WebGL or the Three.js module is unavailable, the full 2D battlefield retains
the interactive map. Spawning and combat use one fixed-step simulation clock.

Press **Space** to start the next battle while the battlefield is focused.
The shortcut stays inactive in menus, dialogs, and focused interface controls.
In 3D, drag the battlefield to orbit the Dzong, or use the camera buttons.
Scroll or pinch to zoom. **N** faces the North road; **Q/E** rotate,
**+/−** zoom, and **R** resets the view. The camera orientation survives window
resizing, and dragging does not select or build a tower on release.
With Playwright installed, run `node scripts/check-browser-camera.cjs` against
the running server to check direct North-road placement, mouse and touch orbit,
zoom, resizing, and modal input blocking. `DZONG_PLAYWRIGHT_MODULE` can point
to an existing Playwright installation; screenshots go to `target/browser-check/camera/`.

The game interface uses `web/css/style.css`, local Marcellus and Inter fonts,
and an inline SVG icon library. It does not require a stylesheet, font, or icon
CDN. Font licenses are bundled in `web/assets/fonts/`. Settings control camera
hints and interface motion; dialogs support Escape and contain keyboard focus.
Run `node scripts/check-browser-ui.cjs` with the server running to verify menus,
settings, construction panels, and result screens at desktop and phone sizes.
It accepts the same `DZONG_PLAYWRIGHT_MODULE` and `DZONG_GAME_URL` environment
variables as the camera checks. Screenshots go to `target/browser-check/ui/`.

Investigation mode keeps one-step `POST /api/game/move/{roomId}` movement.
`POST /api/game/travel/{roomId}` follows the least-cost unlocked room route,
charges the sum of corridor costs, and marks every room on that route visited.
`GET /api/game/route/{roomId}` previews the route, cost, and reachability without
spending time. Open `/investigation.html` to select a destination on the map,
see the route and estimated cost, then choose whether to travel.
An unreachable destination or insufficient remaining time returns HTTP 400
without moving the player. Route weights and locks come from `web/data/state.json`
and the current session state.

## Test

Run `./mvnw test` (Windows: `.\mvnw.cmd test`).
