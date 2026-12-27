package lab.server;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;

@Component
final class ExperimentSocket extends TextWebSocketHandler {
    record Request(String token, String experimentId, Map<String, Object> options) {}
    private final ExperimentRunner runner;
    private final SessionKey key;
    private final ObjectMapper json;
    private final Map<String, ExperimentRunner.Ticket> sessions = new ConcurrentHashMap<>();

    ExperimentSocket(ExperimentRunner runner, SessionKey key, ObjectMapper json) {
        this.runner = runner;
        this.key = key;
        this.json = json;
    }

    @Override public void afterConnectionEstablished(WebSocketSession session) {
        session.setTextMessageSizeLimit(105_000);
    }

    private void emit(WebSocketSession session, String type, Object data) {
        try {
            if (!session.isOpen()) throw new IOException("已断开连接");
            session.sendMessage(new TextMessage(json.writeValueAsString(Map.of("type", type, "data", data))));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override protected void handleTextMessage(WebSocketSession session, TextMessage message) throws IOException {
        String sessionId = session.getId();
        var existing = sessions.get(sessionId);
        if (existing != null) {
            if ("stop".equals(message.getPayload())) existing.cancel();
            return;
        }
        Request request;
        try {
            request = json.readValue(message.getPayload(), Request.class);
        } catch (IOException ex) {
            session.close(CloseStatus.BAD_DATA);
            return;
        }
        if (request == null || !key.matches(request.token())) {
            session.close(CloseStatus.POLICY_VIOLATION);
            return;
        }
        ExperimentPlan plan;
        try {
            plan = ExperimentPlan.parse(request.experimentId(), request.options());
        } catch (IllegalArgumentException e) {
            emit(session, "end", Map.of("status", "invalid", "error", e.getMessage()));
            session.close();
            return;
        }
        var ticket = new ExperimentRunner.Ticket();
        if (sessions.putIfAbsent(sessionId, ticket) != null) return;
        Thread.ofVirtual().name("JavaLab-" + plan.id()).start(() -> {
            try {
                runner.run(ticket, plan, (type, data) -> emit(session, type, data));
            } catch (UncheckedIOException | IllegalStateException ex) {
                ticket.cancel();
            } finally {
                try { session.close(); } catch (IOException ignored) {}
                sessions.remove(sessionId, ticket);
            }
        });
    }

    @Override public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        var ticket = sessions.remove(session.getId());
        if (ticket != null) ticket.cancel();
    }

    @Override public void handleTransportError(WebSocketSession session, Throwable failure) throws IOException {
        afterConnectionClosed(session, CloseStatus.SERVER_ERROR);
        if (session.isOpen()) session.close(CloseStatus.SERVER_ERROR);
    }
}
