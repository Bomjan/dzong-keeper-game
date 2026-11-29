package com.dzong.dzongkeeper.defense;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/defense")
public final class DefenseController {
    private static final String SESSION_KEY = DefenseController.class.getName();

    @GetMapping
    public ResponseEntity<DefenseSession.Snapshot> state(HttpSession session) {
        synchronized (session) {
            return response(game(session).snapshot(System.nanoTime()));
        }
    }

    @PostMapping(value = "/commands", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<DefenseSession.Snapshot> command(@RequestBody DefenseSession.Command command,
                                                           HttpServletRequest request, HttpSession session) {
        String origin = request.getHeader("Origin");
        String expected = request.getScheme() + "://" + request.getHeader("Host");
        if ("cross-site".equals(request.getHeader("Sec-Fetch-Site"))
                || (origin != null && !origin.equals(expected))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Use the same origin as the game");
        }
        synchronized (session) {
            try {
                return response(game(session).command(command, System.nanoTime()));
            } catch (DefenseSession.StaleCommand error) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Game changed; refresh before retrying");
            } catch (IllegalArgumentException error) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, error.getMessage());
            }
        }
    }

    private static DefenseSession game(HttpSession session) {
        var game = (DefenseSession) session.getAttribute(SESSION_KEY);
        if (game == null) {
            game = new DefenseSession(System.nanoTime());
            session.setAttribute(SESSION_KEY, game);
        }
        return game;
    }

    private static ResponseEntity<DefenseSession.Snapshot> response(DefenseSession.Snapshot value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
