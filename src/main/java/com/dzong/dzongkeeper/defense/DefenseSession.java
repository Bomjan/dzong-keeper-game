package com.dzong.dzongkeeper.defense;

import com.dzong.dzongkeeper.towerdefense.engine.GameEngine;
import com.dzong.dzongkeeper.towerdefense.model.GameView;
import com.dzong.dzongkeeper.towerdefense.structures.ScoreAvlTree;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

/** One browser session. Caller holds the session lock for every access, including snapshots. */
final class DefenseSession {
    record Snapshot(String runId, long revision, int speed, GameView game) { }
    record Command(String runId, Long revision, String action, Integer spotId, String type,
                   Integer towerId, Boolean paused, Integer speed, String difficulty) { }
    static final class StaleCommand extends RuntimeException { }
    private final ScoreAvlTree scores = new ScoreAvlTree();
    private GameEngine engine = new GameEngine(scores, "Normal", ThreadLocalRandom.current().nextLong());
    private String runId = UUID.randomUUID().toString();
    private long revision;
    private int speed = 1;
    private long lastTime;
    private long accumulated;

    DefenseSession(long now) { lastTime = now; }

    Snapshot snapshot(long now) {
        advance(now);
        return new Snapshot(runId, revision, speed, engine.view());
    }

    Snapshot command(Command command, long now) {
        if (command == null || command.action() == null) throw new IllegalArgumentException("Missing action");
        if (!runId.equals(command.runId()) || command.revision() == null || command.revision() != revision) {
            throw new StaleCommand();
        }
        // Never accept client elapsed time, combat stats, positions, rewards or scores.
        advance(now);
        switch (command.action()) {
            case "reset" -> {
                if (command.difficulty() == null) throw new IllegalArgumentException("Missing difficulty");
                var next = new GameEngine(scores, command.difficulty(), ThreadLocalRandom.current().nextLong());
                engine = next;
                runId = UUID.randomUUID().toString();
                speed = 1;
                accumulated = 0;
            }
            case "build" -> engine.build(required(command.spotId()), command.type());
            case "upgrade" -> engine.upgrade(required(command.towerId()));
            case "sell" -> engine.sell(required(command.towerId()));
            case "undo" -> engine.undo();
            case "redo" -> engine.redo();
            case "wave" -> { engine.startWave(); accumulated = 0; }
            case "pause" -> {
                if (command.paused() == null) throw new IllegalArgumentException("Missing pause value");
                engine.pause(command.paused());
                accumulated = 0;
            }
            case "speed" -> {
                int value = required(command.speed());
                if (value != 1 && value != 2) throw new IllegalArgumentException("Speed must be 1 or 2");
                speed = value;
            }
            default -> throw new IllegalArgumentException("Unknown action");
        }
        revision++;
        return new Snapshot(runId, revision, speed, engine.view());
    }

    private static int required(Integer value) {
        if (value == null) throw new IllegalArgumentException("Missing ID or speed");
        return value;
    }

    private void advance(long now) {
        long elapsed = Math.max(0, now - lastTime);
        lastTime = now;
        var state = engine.state();
        if (state.paused() || state.finished() || !state.waveActive()) { accumulated = 0; return; }
        // A disconnected/background client cannot leave unlimited catch-up work behind.
        // Freeze and require an explicit resume after five seconds without a request.
        if (elapsed > 5_000_000_000L) {
            engine.pause(true);
            accumulated = 0;
            return;
        }
        accumulated += elapsed * 60 * speed;
        while (accumulated >= 1_000_000_000L) {
            engine.tick();
            accumulated -= 1_000_000_000L;
        }
    }
}
