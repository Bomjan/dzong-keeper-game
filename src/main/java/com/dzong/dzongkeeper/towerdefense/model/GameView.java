package com.dzong.dzongkeeper.towerdefense.model;

import java.util.List;

/** Detached immutable values; no mutable engine objects cross the API boundary. */
public record GameView(GameState state, String difficulty, int maxWave, boolean canUndo, boolean canRedo,
                       int worldWidth, int worldHeight, List<Battlefield.Route> paths,
                       List<Battlefield.Spot> spots, List<String> nextWavePaths,
                       List<TowerType> towerTypes, List<TowerView> towers, List<EnemyView> enemies,
                       List<ShotView> projectiles, List<WarriorView> warriors,
                       List<GameState> waveHistory, List<GameResult> leaderboard) {
    public record TowerType(String type, int cost, int maxLevel) { }
    public record TowerView(int id, int spotId, String type, double x, double y, int level,
                            double range, int damage, int upgradeCost, int refund, boolean canUpgrade) { }
    public record EnemyView(int id, int routeId, double x, double y, int hp, int maxHp) { }
    public record ShotView(long id, int targetId, String type, double x, double y) { }
    /** Guards retain their decorative deployed warrior; combat belongs to the guard tower. */
    public record WarriorView(int id, int towerId, double x, double y) { }
}
