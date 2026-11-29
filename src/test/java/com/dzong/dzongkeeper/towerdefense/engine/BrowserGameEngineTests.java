package com.dzong.dzongkeeper.towerdefense.engine;

import com.dzong.dzongkeeper.towerdefense.model.*;
import com.dzong.dzongkeeper.towerdefense.structures.ScoreAvlTree;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BrowserGameEngineTests {
    @Test
    void browserEconomyHistoryPadsAndGuardVisualsAreOwnedByJava() {
        var game = new GameEngine(new ScoreAvlTree(), "Easy", 1);
        var initial = game.view();
        int id = game.build(1, "guard");
        assertEquals(175, game.state().gold());
        assertEquals(1, game.view().warriors().size());
        assertThrows(IllegalArgumentException.class, () -> game.build(1, "archer"));
        game.upgrade(id); // 60
        assertEquals(115, game.state().gold());
        var upgraded = game.view().towers().getFirst();
        assertEquals(2, upgraded.level());
        assertEquals(18, upgraded.damage());
        assertEquals(125, upgraded.range());
        game.sell(id);
        assertEquals(182, game.state().gold()); // half of 75+60, rounded down
        assertEquals(0, game.view().warriors().size());
        game.undo();
        assertEquals(upgraded, game.view().towers().getFirst());
        assertEquals(1, game.view().warriors().size());
        game.undo(); game.undo();
        assertEquals(initial.state(), game.state());
        game.redo(); game.redo(); game.redo();
        assertEquals(182, game.state().gold());
        game.undo(); game.build(2, "archer");
        assertFalse(game.canRedo());
        game.startWave();
        assertFalse(game.canUndo());
        assertThrows(IllegalArgumentException.class, () -> game.build(3, "archer"));
        assertThrows(IllegalArgumentException.class, () -> game.upgrade(id));
        assertThrows(IllegalArgumentException.class, () -> game.sell(id));
    }
    @Test
    void sameSamplesDriveJavaMovementAndBothRenderersAndSnapshotsAreDetached() {
        var field = new Battlefield();
        assertEquals(12, field.spots().size());
        for (int route = 0; route < 4; route++) {
            var data = field.routes().get(route);
            assertEquals(81, data.samples().size());
            for (int i = 0; i < 81; i++) {
                var actual = field.path(route).positionAt(data.cumulative().get(i));
                assertEquals(data.samples().get(i).x(), actual.x(), 1e-8);
                assertEquals(data.samples().get(i).y(), actual.y(), 1e-8);
            }
            assertEquals(new GamePath.Point(600, 400), field.path(route).positionAt(1e6));
        }
        var game = new GameEngine(new ScoreAvlTree(), "Normal", 2);
        var before = game.view();
        assertThrows(UnsupportedOperationException.class, () -> before.spots().clear());
        game.build(1, "archer");
        assertTrue(before.towers().isEmpty());
        game.startWave();
        game.pause(true);
        var paused = game.view();
        for (int i = 0; i < 100; i++) game.tick();
        assertEquals(paused, game.view());
        game.pause(false);
        for (int i = 0; i < 54; i++) game.tick();
        assertEquals(1, game.view().enemies().size());
        var enemy = game.view().enemies().getFirst();
        assertTrue(game.view().nextWavePaths().contains(field.routes().get(enemy.routeId()).name()));
        assertTrue(game.enemyIndexConsistent());
    }
    @Test
    void fiveWaveVictoryCombatRewardsAndLeaderboardAreComputedExactlyOnce() {
        var scores = new ScoreAvlTree();
        var game = new GameEngine(scores, "Easy", 123);
        for (int wave = 1; wave <= 5; wave++) {
            // Defend each announced route near its spawn before starting this wave.
            for (String route : game.view().nextWavePaths()) {
                int[] spots = switch (route) {
                    case "Top" -> new int[]{1, 2}; case "Bottom" -> new int[]{6, 5};
                    case "Left" -> new int[]{7, 8}; default -> new int[]{12, 11};
                };
                for (int spot : spots) {
                    boolean occupied = game.view().towers().stream().anyMatch(t -> t.spotId() == spot);
                    if (!occupied && game.state().gold() >= 50) game.build(spot, "archer");
                }
            }
            for (var tower : game.view().towers()) {
                while (game.view().towers().stream().filter(t -> t.id() == tower.id()).findFirst().orElseThrow().canUpgrade())
                    game.upgrade(tower.id());
            }
            game.startWave();
            for (int i = 0; i < 10000 && game.state().waveActive(); i++) { game.tick(); assertTrue(game.enemyIndexConsistent()); }
            assertEquals(wave, game.state().wavesCompleted(), "wave " + wave);
        }
        assertTrue(game.state().result().victory());
        assertEquals(1, scores.size());
        assertEquals(game.state().kills() * 10 + 500 + game.state().lives() * 20, game.state().result().score());
        var before = game.view();
        for (int i = 0; i < 100; i++) game.tick();
        assertEquals(before, game.view());
        assertEquals(1, scores.size());
        assertEquals(before.leaderboard(), new GameEngine(scores, "Hard", 99).view().leaderboard());
    }
    @Test
    void defeatStopsCombatAndRecordsOnlyOneServerResult() {
        var scores = new ScoreAvlTree();
        var game = new GameEngine(scores, "Hard", 7);
        game.startWave();
        for (int i = 0; i < 10000; i++) game.tick();
        assertTrue(game.state().finished());
        assertFalse(game.state().result().victory());
        assertEquals(0, game.state().lives());
        assertEquals(0, game.view().projectiles().size());
        assertEquals(1, scores.size());
        assertThrows(IllegalArgumentException.class, game::undo);
    }
}
