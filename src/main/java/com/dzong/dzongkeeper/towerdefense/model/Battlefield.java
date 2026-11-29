package com.dzong.dzongkeeper.towerdefense.model;

import java.util.ArrayList;
import java.util.List;

/** Fixed world units, independent of viewport size. The renderer consumes these same samples. */
public final class Battlefield {
    public static final int WIDTH = 1200, HEIGHT = 800;
    public record Route(String name, List<GamePath.Point> samples, List<Double> cumulative) { }
    public record Spot(int id, double x, double y) { }
    private final List<Route> routes;
    private final List<Spot> spots;
    private final GamePath[] paths;

    public Battlefield() {
        var starts = List.of(new GamePath.Point(600, 0), new GamePath.Point(600, 800),
                new GamePath.Point(0, 400), new GamePath.Point(1200, 400));
        String[] names = {"Top", "Bottom", "Left", "Right"};
        var routes = new ArrayList<Route>();
        paths = new GamePath[4];
        for (int route = 0; route < 4; route++) {
            var start = starts.get(route);
            double dx = 600 - start.x(), dy = 400 - start.y(), length = Math.hypot(dx, dy);
            double nx = -dy / length, ny = dx / length, bend = 56;
            var samples = new ArrayList<GamePath.Point>();
            var cumulative = new ArrayList<Double>();
            double distance = 0;
            for (int i = 0; i <= 80; i++) {
                double t = i / 80.0, mt = 1 - t;
                var point = new GamePath.Point(
                        mt * mt * mt * start.x() + 3 * mt * mt * t * (start.x() + dx * .33 + nx * bend)
                                + 3 * mt * t * t * (start.x() + dx * .67 - nx * bend) + t * t * t * 600,
                        mt * mt * mt * start.y() + 3 * mt * mt * t * (start.y() + dy * .33 + ny * bend)
                                + 3 * mt * t * t * (start.y() + dy * .67 - ny * bend) + t * t * t * 400);
                if (i > 0) distance += GamePath.distance(samples.getLast(), point);
                samples.add(point);
                cumulative.add(distance);
            }
            routes.add(new Route(names[route], List.copyOf(samples), List.copyOf(cumulative)));
            paths[route] = new GamePath(samples.toArray(GamePath.Point[]::new));
        }
        this.routes = List.copyOf(routes);
        this.spots = List.of(new Spot(1,545,100), new Spot(2,655,180), new Spot(3,545,260),
                new Spot(4,655,540), new Spot(5,545,620), new Spot(6,655,700),
                new Spot(7,160,345), new Spot(8,280,455), new Spot(9,400,345),
                new Spot(10,800,455), new Spot(11,920,345), new Spot(12,1040,455));
    }
    public List<Route> routes() { return routes; }
    public List<Spot> spots() { return spots; }
    public GamePath path(int route) { return paths[route]; }
    public Spot spot(int id) {
        return spots.stream().filter(s -> s.id() == id).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unknown build pad"));
    }
    public int routeId(GamePath path) {
        for (int i = 0; i < paths.length; i++) if (paths[i] == path) return i;
        throw new IllegalArgumentException("Unknown route");
    }
}
