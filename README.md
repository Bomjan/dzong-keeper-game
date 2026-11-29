# The Last Dzong Keeper

A Java-authoritative tower-defense game with a Three.js browser view, a standalone
console demo, and a Spring Boot investigation mode.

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
Java's `GameEngine` owns browser spawning, targeting, combat, economy, edit history,
wave progression, and the AVL leaderboard. JavaScript renders snapshots and sends
input commands. Each HTTP session gets its own engine and leaderboard; resets keep
that session's scores. The server advances a fixed 60 ticks per second, with 1x/2x
speed and a disconnect pause after five seconds without a request.

The browser uses a fixed 1200×800 world: resizing changes the view, never the rules.
Tower edits and undo/redo are available between waves; upgrades stop at level 3.
Selling returns half the actual investment. The console retains its original map,
prices, and three-wave demo through the same engine. See the
[API, rules, and architecture](docs/java-authoritative-defense.md).

Run `node web/js/main.test.cjs` for renderer/input/network contract checks.
A playable browser game requires the Spring Boot server. GitHub Pages remains a
visual preview and does not run a second JavaScript simulation.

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
