package com.dzong.dzongkeeper.defense;

import java.net.*;
import java.net.http.*;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DefenseApiTests {
    @LocalServerPort int port;
    final ObjectMapper mapper = new ObjectMapper();
    HttpClient player() { return HttpClient.newBuilder().cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL)).build(); }
    HttpRequest request(String method, String path, String body, String origin) {
        var builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
        if (body != null) builder.header("Content-Type", "application/json");
        if (origin != null) builder.header("Origin", origin);
        return builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body)).build();
    }
    HttpResponse<String> get(HttpClient client) throws Exception {
        return client.send(request("GET", "/api/defense", null, null), HttpResponse.BodyHandlers.ofString());
    }
    String body(JsonNode snapshot, String action, String extra) {
        return "{\"runId\":\"" + snapshot.path("runId").asText() + "\",\"revision\":" + snapshot.path("revision").asLong()
                + ",\"action\":\"" + action + "\"" + extra + "}";
    }
    HttpResponse<String> post(HttpClient client, String body) throws Exception {
        return client.send(request("POST", "/api/defense/commands", body, null), HttpResponse.BodyHandlers.ofString());
    }
    @Test
    void isolatesPlayersAndResetAndNeverAcceptsAnArbitrarySessionId() throws Exception {
        var a = player(); var b = player();
        var initial = mapper.readTree(get(a).body());
        assertNotEquals(initial.path("runId"), mapper.readTree(get(b).body()).path("runId"));
        var built = post(a, body(initial, "build", ",\"spotId\":1,\"type\":\"archer\",\"gold\":99999,\"damage\":99999"));
        assertEquals(200, built.statusCode(), built.body());
        assertEquals(100, mapper.readTree(built.body()).at("/game/state/gold").asInt());
        assertEquals(150, mapper.readTree(get(b).body()).at("/game/state/gold").asInt());
        assertEquals("no-store", get(a).headers().firstValue("Cache-Control").orElseThrow());
        var reset = post(a, body(mapper.readTree(built.body()), "reset", ",\"difficulty\":\"Easy\""));
        assertEquals(250, mapper.readTree(reset.body()).at("/game/state/gold").asInt());
        assertEquals(0, mapper.readTree(reset.body()).at("/game/towers").size());
        assertEquals(150, mapper.readTree(get(b).body()).at("/game/state/gold").asInt());
        assertEquals(409, post(b, body(initial, "wave", "")).statusCode());
    }
    @Test
    void concurrentDuplicateCommandsCommitOnceAndOldRunIsRejectedAfterReset() throws Exception {
        var a = player(); var initial = mapper.readTree(get(a).body());
        String command = body(initial, "build", ",\"spotId\":1,\"type\":\"archer\"");
        var first = a.sendAsync(request("POST", "/api/defense/commands", command, null), HttpResponse.BodyHandlers.ofString());
        var second = a.sendAsync(request("POST", "/api/defense/commands", command, null), HttpResponse.BodyHandlers.ofString());
        CompletableFuture.allOf(first, second).join();
        assertEquals(609, first.join().statusCode() + second.join().statusCode());
        var state = mapper.readTree(get(a).body());
        assertEquals(1, state.at("/game/towers").size());
        assertEquals(100, state.at("/game/state/gold").asInt());
        assertEquals(200, post(a, body(state, "reset", ",\"difficulty\":\"Normal\"")).statusCode());
        assertEquals(409, post(a, command).statusCode());
    }
    @Test
    void rejectsInvalidRequestsAndCrossOriginMutations() throws Exception {
        var a = player(); var initial = mapper.readTree(get(a).body());
        for (String command : new String[]{body(initial, "build", ",\"spotId\":99,\"type\":\"archer\""),
                body(initial, "build", ",\"spotId\":1,\"type\":\"unknown\""),
                body(initial, "upgrade", ""), body(initial, "speed", ",\"speed\":-1"),
                body(initial, "tick", ""), "{}", "{"}) {
            assertEquals(400, post(a, command).statusCode(), command);
        }
        String build = body(initial, "build", ",\"spotId\":1,\"type\":\"archer\"");
        assertEquals(403, a.send(request("POST", "/api/defense/commands", build, "https://other.example"),
                HttpResponse.BodyHandlers.ofString()).statusCode());
        var form = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/defense/commands"))
                .header("Content-Type", "text/plain").POST(HttpRequest.BodyPublishers.ofString(build)).build();
        assertEquals(415, a.send(form, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals(initial, mapper.readTree(get(a).body()));
        assertEquals(200, a.send(request("POST", "/api/defense/commands", build, "http://localhost:" + port),
                HttpResponse.BodyHandlers.ofString()).statusCode());
    }
}
