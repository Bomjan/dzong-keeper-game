package com.dzong.dzongkeeper.towerdefense.engine;

import com.dzong.dzongkeeper.towerdefense.model.Enemy;
import com.dzong.dzongkeeper.towerdefense.model.Battlefield;
import com.dzong.dzongkeeper.towerdefense.model.GameView;
import java.util.List;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Random;
import com.dzong.dzongkeeper.towerdefense.model.GamePath;
import com.dzong.dzongkeeper.towerdefense.model.GameResult;
import com.dzong.dzongkeeper.towerdefense.model.GameState;
import com.dzong.dzongkeeper.towerdefense.model.Projectile;
import com.dzong.dzongkeeper.towerdefense.model.Tower;
import com.dzong.dzongkeeper.towerdefense.structures.Array;
import com.dzong.dzongkeeper.towerdefense.structures.CircularQueue;
import com.dzong.dzongkeeper.towerdefense.structures.EnemyHashTable;
import com.dzong.dzongkeeper.towerdefense.structures.Stack;
import com.dzong.dzongkeeper.towerdefense.structures.ScoreAvlTree;
import com.dzong.dzongkeeper.towerdefense.structures.SpatialHashGrid;

/** Deterministic simulation: the game advances only when tick() is called. */
public final class GameEngine {
    private final GamePath path = new GamePath(
            new GamePath.Point(0, 0),
            new GamePath.Point(12, 0),
            new GamePath.Point(12, 12)
    );
    private final Array<Enemy> enemies = new Array<>();
    private final Array<Tower> towers = new Array<>();
    private final CircularQueue<Projectile> projectiles = new CircularQueue<>();
    private final Stack<GameState> waveHistory = new Stack<>();
    private final Stack<TowerEdit> undoStack = new Stack<>();
    private final Stack<TowerEdit> redoStack = new Stack<>();
    private final EnemyHashTable index = new EnemyHashTable();
    private final WaveManager waves;
    private final TargetSelector selector = new TargetSelector();
    private final SpatialHashGrid grid;
    private final Battlefield battlefield;
    private final String difficulty;
    private final double multiplier;
    private final Random random;
    private final int[] nextRoutes = new int[2];
    private long nextShotId = 1;
    private final ScoreAvlTree leaderboard;

    private long tick;
    private int gold = 120;
    private int lives = 5;
    private int wave;
    private int wavesCompleted;
    private int kills;
    private int nextTowerId = 1;
    private boolean paused;
    private boolean finished;
    private boolean waveActive;
    private GameResult result;

    private enum EditType { BUILD, UPGRADE, SELL }
    private record TowerEdit(EditType type, Tower tower, int index, int amount) { }

    public GameEngine() {
        this(new ScoreAvlTree());
    }

    public GameEngine(ScoreAvlTree leaderboard) { this(leaderboard, null, 0); }

    /** Browser profile, with Java-owned routes, rules and randomness. Null retains the console demo. */
    public GameEngine(ScoreAvlTree leaderboard, String difficulty, long seed) {
        this.difficulty = difficulty;
        this.random = new Random(seed);
        this.battlefield = difficulty == null ? null : new Battlefield();
        this.waves = new WaveManager(difficulty == null ? 3 : 5);
        this.grid = new SpatialHashGrid(difficulty == null ? 4 : 100);
        this.multiplier = switch (difficulty == null ? "Console" : difficulty) {
            case "Console" -> {
                if (difficulty != null) throw new IllegalArgumentException("Unknown difficulty");
                yield 1;
            }
            case "Easy" -> 1.15;
            case "Normal" -> 1.5;
            case "Hard" -> 2;
            default -> throw new IllegalArgumentException("Unknown difficulty");
        };
        if (difficulty != null) {
            gold = switch (difficulty) { case "Easy" -> 250; case "Hard" -> 100; default -> 150; };
            pickNextRoutes();
        }
        if (leaderboard == null) {
            throw new IllegalArgumentException("Missing leaderboard");
        }
        this.leaderboard = leaderboard;
    }

    public GameState state() {
        return new GameState(
                tick, gold, lives, wave, wavesCompleted, kills,
                enemies.size(), towers.size(), projectiles.size(), waves.pending(),
                waveActive, paused, finished, result
        );
    }

    /** Completed wave snapshots, newest first. */
    public Array<GameState> waveHistory() {
        return waveHistory.snapshot();
    }

    public int build(double x, double y) {
        ensurePlaying();
        if (battlefield != null) throw new IllegalArgumentException("Choose a build pad and tower type");
        GamePath.Point position = new GamePath.Point(x, y);
        if (x < 0 || x > 20 || y < 0 || y > 20) {
            throw new IllegalArgumentException("Build coordinates must be in [0,20]");
        }
        // The route follows y=0 for x=0..12, then x=12 for y=0..12.
        if ((y == 0 && x <= 12) || (x == 12 && y <= 12)) {
            throw new IllegalArgumentException("Cannot build on the path");
        }
        for (int i = 0; i < towers.size(); i++) {
            if (GamePath.distance(position, towers.get(i).position()) < 1) {
                throw new IllegalArgumentException("Tower positions must be at least one unit apart");
            }
        }

        requireGold(Tower.COST);
        Tower tower = new Tower(nextTowerId++, x, y);
        towers.add(tower);
        gold -= Tower.COST;
        record(new TowerEdit(EditType.BUILD, tower, towers.size() - 1, Tower.COST));
        return tower.getId();
    }

    public int build(int spotId, String type) {
        ensurePlaying();
        ensurePreparation();
        if (battlefield == null) throw new IllegalArgumentException("Build pads require the browser profile");
        Battlefield.Spot spot = battlefield.spot(spotId);
        Tower.Kind kind;
        try { kind = Tower.Kind.valueOf(type.toUpperCase(Locale.ROOT)); }
        catch (RuntimeException error) { throw new IllegalArgumentException("Unknown tower type"); }
        if (kind == Tower.Kind.CONSOLE) throw new IllegalArgumentException("Unknown tower type");
        for (int i = 0; i < towers.size(); i++) {
            if (towers.get(i).spotId() == spotId) throw new IllegalArgumentException("Build pad occupied");
        }
        requireGold(kind.cost);
        Tower tower = new Tower(nextTowerId++, spot.x(), spot.y(), kind, spotId);
        towers.add(tower);
        gold -= kind.cost;
        record(new TowerEdit(EditType.BUILD, tower, towers.size() - 1, kind.cost));
        return tower.getId();
    }

    public void upgrade(int id) {
        ensurePlaying();
        if (battlefield != null) ensurePreparation();
        Tower tower = tower(id);
        if (tower.getLevel() == Tower.MAX_LEVEL) {
            throw new IllegalArgumentException("Tower already at maximum level");
        }
        int cost = tower.upgradeCost();
        requireGold(cost);
        tower.upgrade();
        gold -= cost;
        record(new TowerEdit(EditType.UPGRADE, tower, -1, cost));
    }

    public void sell(int id) {
        ensurePlaying();
        if (battlefield != null) ensurePreparation();
        Tower tower = tower(id);
        for (int i = 0; i < towers.size(); i++) {
            if (towers.get(i) == tower) {
                int refund = tower.refund();
                gold += refund;
                towers.delete(i);
                record(new TowerEdit(EditType.SELL, tower, i, refund));
                return;
            }
        }
    }

    private Tower tower(int id) {
        for (int i = 0; i < towers.size(); i++) {
            Tower tower = towers.get(i);
            if (tower.getId() == id) {
                return tower;
            }
        }
        throw new IllegalArgumentException("Unknown tower ID: " + id);
    }

    private void requireGold(int cost) {
        if (gold < cost) {
            throw new IllegalArgumentException("Not enough gold: need " + cost);
        }
    }

    private void ensurePlaying() {
        if (finished) {
            throw new IllegalArgumentException("Game finished; use new to play again");
        }
    }

    private void ensurePreparation() {
        if (waveActive) {
            throw new IllegalArgumentException("Tower edits are available between waves only");
        }
    }

    private void record(TowerEdit edit) {
        undoStack.push(edit);
        redoStack.clear();
    }

    private void clearEdits() {
        undoStack.clear();
        redoStack.clear();
    }

    public boolean canUndo() { return !finished && !waveActive && !undoStack.isEmpty(); }

    public boolean canRedo() { return !finished && !waveActive && !redoStack.isEmpty(); }

    /** Reverses the most recent tower edit while simulation state is unchanged. */
    public void undo() {
        ensurePlaying();
        ensurePreparation();
        TowerEdit edit = undoStack.pop();
        if (edit == null) throw new IllegalArgumentException("Nothing to undo");
        switch (edit.type()) {
            case BUILD -> {
                towers.delete(edit.index());
                gold += edit.amount();
                nextTowerId--;
            }
            case UPGRADE -> {
                edit.tower().downgrade();
                gold += edit.amount();
            }
            case SELL -> {
                towers.add(edit.index(), edit.tower());
                gold -= edit.amount();
            }
        }
        redoStack.push(edit);
    }

    /** Reapplies the most recently undone tower edit. */
    public void redo() {
        ensurePlaying();
        ensurePreparation();
        TowerEdit edit = redoStack.pop();
        if (edit == null) throw new IllegalArgumentException("Nothing to redo");
        switch (edit.type()) {
            case BUILD -> {
                towers.add(edit.index(), edit.tower());
                gold -= edit.amount();
                nextTowerId++;
            }
            case UPGRADE -> {
                edit.tower().upgrade();
                gold -= edit.amount();
            }
            case SELL -> {
                towers.delete(edit.index());
                gold += edit.amount();
            }
        }
        undoStack.push(edit);
    }

    public void pause(boolean value) {
        ensurePlaying();
        paused = value;
    }

    public void startWave() {
        ensurePlaying();
        if (paused || waveActive) {
            throw new IllegalArgumentException("Resume or finish the current wave first");
        }
        clearEdits();
        if (battlefield == null) waves.schedule(wave + 1, tick, path);
        else waves.scheduleBrowser(wave + 1, tick,
                new GamePath[]{battlefield.path(nextRoutes[0]), battlefield.path(nextRoutes[1])}, multiplier);
        wave++;
        waveActive = true;
    }

    public void tick() {
        if (paused || finished || !waveActive) {
            return;
        }

        clearEdits();
        tick++;
        spawnDueEnemies();
        moveEnemies();
        fireReadyTowers();
        advanceProjectiles();
        removeDefeatedOrEscapedEnemies();

        if (lives == 0) {
            finish(false);
        } else if (waves.pending() == 0 && enemies.size() == 0) {
            completeWave();
        }
    }

    private void spawnDueEnemies() {
        Enemy spawned;
        while ((spawned = waves.spawnDue(tick)) != null) {
            index.put(spawned);
            enemies.add(spawned);
            grid.add(spawned);
        }
    }

    private void moveEnemies() {
        for (int i = 0; i < enemies.size(); i++) {
            Enemy enemy = enemies.get(i);
            int oldX = grid.cellX(enemy.position().x());
            int oldY = grid.cellY(enemy.position().y());
            enemy.move();
            grid.update(enemy, oldX, oldY);
        }
    }

    private void fireReadyTowers() {
        for (int i = 0; i < towers.size(); i++) {
            Tower tower = towers.get(i);
            if (!tower.ready(tick)) {
                continue;
            }
            Enemy target = selector.select(tower, grid);
            if (target != null) {
                projectiles.add(new Projectile(tower.position(), target.getId(), tower.damage(), battlefield == null ? 4 : 8,
                        nextShotId++, tower.kind().name().toLowerCase(Locale.ROOT)));
                tower.fired(tick);
            }
        }
    }

    private void advanceProjectiles() {
        int activeAtStart = projectiles.size();
        for (int i = 0; i < activeAtStart; i++) {
            Projectile shot = projectiles.poll();
            if (!shot.advance(index.get(shot.targetId()))) {
                projectiles.add(shot);
            }
        }
    }

    private void removeDefeatedOrEscapedEnemies() {
        for (int i = enemies.size() - 1; i >= 0; i--) {
            Enemy enemy = enemies.get(i);
            if (enemy.isAlive() && !enemy.hasEscaped()) {
                continue;
            }

            if (!enemy.isAlive()) {
                kills++;
                gold += enemy.getGoldReward();
            } else {
                lives = Math.max(0, lives - 1);
            }
            index.remove(enemy.getId());
            grid.remove(enemy);
            enemies.delete(i);
        }
    }

    private void completeWave() {
        wavesCompleted++;
        waveActive = false;
        while (projectiles.size() > 0) {
            projectiles.poll();
        }
        waveHistory.push(state());
        if (wave == (battlefield == null ? 3 : 5)) finish(true);
        else if (battlefield != null) pickNextRoutes();
    }

    private void finish(boolean victory) {
        finished = true;
        waveActive = false;
        clearEdits();
        while (projectiles.poll() != null) { /* No combat remains after a result. */ }
        int score = kills * 10 + wavesCompleted * 100 + lives * 20;
        result = new GameResult(leaderboard.nextResultId(), score, wavesCompleted, lives, victory);
        leaderboard.add(result);
    }

    private void pickNextRoutes() {
        nextRoutes[0] = random.nextInt(4);
        nextRoutes[1] = (nextRoutes[0] + 1 + random.nextInt(3)) % 4;
    }

    private static <T> List<T> values(Array<T> source) {
        var values = new ArrayList<T>();
        for (int i = 0; i < source.size(); i++) values.add(source.get(i));
        return List.copyOf(values);
    }

    public GameView view() {
        if (battlefield == null) throw new IllegalArgumentException("Browser view requires browser profile");
        var towerViews = new ArrayList<GameView.TowerView>();
        var warriorViews = new ArrayList<GameView.WarriorView>();
        for (int i = 0; i < towers.size(); i++) {
            Tower t = towers.get(i);
            String type = t.kind().name().toLowerCase(Locale.ROOT);
            towerViews.add(new GameView.TowerView(t.getId(), t.spotId(), type, t.position().x(),
                    t.position().y(), t.getLevel(), t.range(), t.damage(), t.upgradeCost(), t.refund(),
                    !finished && !waveActive && t.getLevel() < Tower.MAX_LEVEL && gold >= t.upgradeCost()));
            if (t.kind() == Tower.Kind.GUARD) warriorViews.add(new GameView.WarriorView(t.getId(), t.getId(),
                    t.position().x() + 15, t.position().y() + 15));
        }
        var enemyViews = new ArrayList<GameView.EnemyView>();
        for (int i = 0; i < enemies.size(); i++) {
            Enemy e = enemies.get(i);
            enemyViews.add(new GameView.EnemyView(e.getId(), battlefield.routeId(e.path()),
                    e.position().x(), e.position().y(), e.getHealth(), e.maxHealth()));
        }
        var shots = new ArrayList<GameView.ShotView>();
        var activeShots = projectiles.snapshot();
        for (int i = 0; i < activeShots.size(); i++) {
            Projectile p = activeShots.get(i);
            shots.add(new GameView.ShotView(p.id(), p.targetId(), p.type(), p.position().x(), p.position().y()));
        }
        var catalog = new ArrayList<GameView.TowerType>();
        for (Tower.Kind kind : Tower.Kind.values()) {
            if (kind != Tower.Kind.CONSOLE) catalog.add(new GameView.TowerType(
                    kind.name().toLowerCase(Locale.ROOT), kind.cost, Tower.MAX_LEVEL));
        }
        return new GameView(state(), difficulty, 5, canUndo(), canRedo(), Battlefield.WIDTH, Battlefield.HEIGHT,
                battlefield.routes(), battlefield.spots(),
                List.of(battlefield.routes().get(nextRoutes[0]).name(), battlefield.routes().get(nextRoutes[1]).name()),
                List.copyOf(catalog), List.copyOf(towerViews), List.copyOf(enemyViews), List.copyOf(shots),
                List.copyOf(warriorViews), values(waveHistory()), values(leaderboard.top(10)));
    }

    public boolean enemyIndexConsistent() {
        if (index.size() != enemies.size()) {
            return false;
        }
        for (int i = 0; i < enemies.size(); i++) {
            Enemy enemy = enemies.get(i);
            if (index.get(enemy.getId()) != enemy) {
                return false;
            }
        }
        return true;
    }

    public String details() {
        StringBuilder out = new StringBuilder("Route: (0,0) -> (12,0) -> Dzong (12,12)\n");
        for (int i = 0; i < towers.size(); i++) {
            Tower tower = towers.get(i);
            out.append("Tower #").append(tower.getId())
                    .append(" at ").append(tower.position())
                    .append(" level ").append(tower.getLevel())
                    .append('\n');
        }
        for (int i = 0; i < enemies.size(); i++) {
            Enemy enemy = enemies.get(i);
            out.append("Enemy #").append(enemy.getId())
                    .append(" HP ").append(enemy.getHealth())
                    .append(" at ").append(enemy.position())
                    .append('\n');
        }
        return out.toString();
    }
}
