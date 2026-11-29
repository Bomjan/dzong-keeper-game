package com.dzong.dzongkeeper.defense;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DefenseSessionTests {
    private DefenseSession.Snapshot action(DefenseSession game, long now, String action,
                                            Integer spot, String type, Integer tower, Boolean paused, Integer speed, String difficulty) {
        var state = game.snapshot(now);
        return game.command(new DefenseSession.Command(state.runId(), state.revision(), action,
                spot, type, tower, paused, speed, difficulty), now);
    }
    @Test
    void serverClockOwnsSpawningPauseResumeSpeedAndDisconnectCatchup() {
        var game = new DefenseSession(0);
        action(game, 0, "wave", null, null, null, null, null, null);
        var first = game.snapshot(1_000_000_000L);
        assertEquals(60, first.game().state().tick());
        assertEquals(1, first.game().enemies().size());
        action(game, 1_000_000_000L, "pause", null, null, null, true, null, null);
        assertEquals(first.game().state().tick(), game.snapshot(4_000_000_000L).game().state().tick());
        action(game, 4_000_000_000L, "pause", null, null, null, false, null, null);
        action(game, 4_000_000_000L, "speed", null, null, null, null, 2, null);
        assertEquals(180, game.snapshot(5_000_000_000L).game().state().tick());
        var disconnected = game.snapshot(11_000_000_000L);
        assertTrue(disconnected.game().state().paused());
        assertEquals(180, disconnected.game().state().tick());
        action(game, 11_000_000_000L, "pause", null, null, null, false, null, null);
        assertEquals(300, game.snapshot(12_000_000_000L).game().state().tick());
    }
    @Test
    void rapidPollingCannotAccelerateTimeAndFractionsDoNotDisappear() {
        var fast = new DefenseSession(0);
        var slow = new DefenseSession(0);
        action(fast, 0, "wave", null, null, null, null, null, null);
        action(slow, 0, "wave", null, null, null, null, null, null);
        for (long now = 1_000_000; now <= 1_000_000_000; now += 1_000_000) fast.snapshot(now);
        assertEquals(60, fast.snapshot(1_000_000_000).game().state().tick());
        assertEquals(slow.snapshot(1_000_000_000).game().state(), fast.snapshot(1_000_000_000).game().state());
    }
    @Test
    void commandLeaseRejectsDuplicatesAndPreviousRunsWithoutChargingTwice() {
        var game = new DefenseSession(0);
        var before = game.snapshot(0);
        var build = new DefenseSession.Command(before.runId(), before.revision(), "build", 1, "archer", null, null, null, null);
        var built = game.command(build, 0);
        assertEquals(100, built.game().state().gold());
        assertThrows(DefenseSession.StaleCommand.class, () -> game.command(build, 0));
        var reset = action(game, 0, "reset", null, null, null, null, null, "Hard");
        assertNotEquals(before.runId(), reset.runId());
        assertEquals(100, reset.game().state().gold());
        assertThrows(DefenseSession.StaleCommand.class, () -> game.command(build, 0));
    }
    @Test
    void resetKeepsOnlyThisSessionsServerComputedResults() {
        var game = new DefenseSession(0);
        action(game, 0, "wave", null, null, null, null, null, null);
        long now = 0;
        DefenseSession.Snapshot state;
        do {
            now += 1_000_000_000L;
            state = game.snapshot(now);
        } while (!state.game().state().finished() && now < 100_000_000_000L);
        assertTrue(state.game().state().finished());
        assertEquals(1, state.game().leaderboard().size());
        var results = state.game().leaderboard();
        assertEquals(results, game.snapshot(now + 1_000_000_000L).game().leaderboard());
        var reset = action(game, now + 1_000_000_000L, "reset", null, null, null, null, null, "Easy");
        assertEquals(results, reset.game().leaderboard());
        assertNull(reset.game().state().result());
        assertTrue(new DefenseSession(now).snapshot(now).game().leaderboard().isEmpty());
    }

    @Test
    void invalidCommandsDoNotSpendGoldOrConsumeTheRevision() {
        var game = new DefenseSession(0);
        var before = game.snapshot(0);
        for (var bad : new DefenseSession.Command[]{
                new DefenseSession.Command(before.runId(), 0L, "build", -1, "archer", null, null, null, null),
                new DefenseSession.Command(before.runId(), 0L, "build", 1, "console", null, null, null, null),
                new DefenseSession.Command(before.runId(), 0L, "build", 1, null, null, null, null, null),
                new DefenseSession.Command(before.runId(), 0L, "speed", null, null, null, null, 100, null),
                new DefenseSession.Command(before.runId(), 0L, "reset", null, null, null, null, null, "Impossible"),
                new DefenseSession.Command(before.runId(), 0L, "reset", null, null, null, null, null, "Console"),
                new DefenseSession.Command(before.runId(), 0L, "tick", null, null, null, null, null, null)}) {
            assertThrows(IllegalArgumentException.class, () -> game.command(bad, 0));
            assertEquals(before, game.snapshot(0));
        }
    }
}
