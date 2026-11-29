package com.dzong.dzongkeeper.towerdefense.model;

public final class Tower {
    public static final int COST = 40;
    public static final int UPGRADE_COST = 30;
    public static final int MAX_LEVEL = 3;

    public enum Kind {
        CONSOLE(40, 8, 2, 12), ARCHER(50, 130, 45, 20),
        CANNON(100, 110, 90, 45), MAGE(150, 140, 60, 30), GUARD(75, 120, 120, 15);
        public final int cost, range, fireRate, damage;
        Kind(int cost, int range, int fireRate, int damage) {
            this.cost = cost; this.range = range; this.fireRate = fireRate; this.damage = damage;
        }
    }

    private final int id;
    private final GamePath.Point position;
    private final Kind kind;
    private final int spotId;
    private int level = 1;
    private long nextFireTick;

    public Tower(int id, double x, double y) { this(id, x, y, Kind.CONSOLE, 0); }
    public Tower(int id, double x, double y, Kind kind, int spotId) {
        if (id <= 0 || kind == null) throw new IllegalArgumentException("Invalid tower");
        this.id = id; this.position = new GamePath.Point(x, y); this.kind = kind; this.spotId = spotId;
    }
    public int getId() { return id; }
    public int getLevel() { return level; }
    public Kind kind() { return kind; }
    public int spotId() { return spotId; }
    public GamePath.Point position() { return position; }
    public double range() { return kind == Kind.CONSOLE ? 7 + level : kind.range + (level - 1) * 5; }
    public int damage() {
        if (kind == Kind.CONSOLE) return 8 + level * 4;
        int damage = kind.damage;
        for (int i = 1; i < level; i++) damage = (int) Math.floor(damage * 1.2);
        return damage;
    }
    public int upgradeCost() { return kind == Kind.CONSOLE ? UPGRADE_COST : kind.cost * 4 * level / 5; }
    public int refund() {
        int investment = kind.cost;
        for (int i = 1; i < level; i++) investment += kind == Kind.CONSOLE ? UPGRADE_COST : kind.cost * 4 * i / 5;
        return investment / 2;
    }
    public boolean ready(long tick) { return tick >= nextFireTick; }
    public void fired(long tick) { nextFireTick = tick + kind.fireRate; }
    public void upgrade() {
        if (level == MAX_LEVEL) throw new IllegalArgumentException("Tower already at maximum level");
        level++;
    }
    public void downgrade() {
        if (level == 1) throw new IllegalArgumentException("Tower already at minimum level");
        level--;
    }
}
