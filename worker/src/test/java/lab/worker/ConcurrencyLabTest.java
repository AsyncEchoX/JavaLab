package lab.worker;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.LockSupport;

import static org.junit.jupiter.api.Assertions.*;

@Timeout(12)
class ConcurrencyLabTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @ParameterizedTest
    @ValueSource(strings = {
            "thread-create", "thread-state", "synchronized", "reentrant-lock", "fair-lock",
            "cas", "aba", "atomic-integer", "volatile", "happens-before", "reordering", "aqs",
            "condition", "lock-support", "count-down-latch", "cyclic-barrier", "semaphore",
            "thread-local", "completable-future", "deadlock", "livelock", "starvation",
            "producer-consumer", "virtual-thread"})
    void observeRealEventsAndOutcomes(String id) throws Exception {
        var rows = new ArrayList<Row>();
        ConcurrencyLab.run(id, Map.of(), new Trace(event -> rows.add(new Row(event))));
        assertTrue(rows.size() >= 3);
        assertTrue(rows.size() <= 100);
        int sequence = 0;
        double time = -1;
        for (Row row : rows) {
            var event = row.event;
            assertEquals(++sequence, event.get("seq"));
            assertTrue((Double) event.get("atMs") >= time);
            time = (Double) event.get("atMs");
            assertTrue((Integer) event.get("line") > 0);
            assertFalse(((String) event.get("message")).isBlank());
            assertTrue(row.threads().size() <= 5); // Controller plus <= 4 experimental workers
            assertTrue(row.threads().containsKey((String) event.get("actor")));
            row.threads().values().forEach(state -> assertDoesNotThrow(() -> Thread.State.valueOf(state)));
            assertTrue(JSON.writeValueAsBytes(event).length < 8192);
        }
        Row last = rows.getLast();
        switch (id) {
            case "thread-create" -> {
                assertEquals("IllegalThreadStateException", last.value("exception"));
                assertEquals(42, last.value("result"));
                assertFalse((Boolean) last.value("isAlive"));
            }
            case "thread-state" -> {
                var expected = List.of("NEW", "RUNNABLE", "BLOCKED", "WAITING", "TIMED_WAITING", "TERMINATED");
                assertEquals(expected, rows.stream().map(r -> r.value("state")).toList());
                assertEquals(expected, rows.stream().map(r -> r.threads().get("观察对象")).toList());
                assertEquals(expected, last.view().get("history"));
                assertEquals(List.of("NEW"), rows.getFirst().view().get("history"));
            }
            case "synchronized" -> {
                assertEquals(2, last.value("count"));
                assertEquals("BLOCKED", one(rows, "blocked").threads().get("竞争者"));
            }
            case "reentrant-lock" -> {
                assertEquals(2, one(rows, "reenter").value("holdCount"));
                assertEquals(1, one(rows, "partial-release").value("holdCount"));
                assertEquals(false, last.value("locked"));
            }
            case "fair-lock" -> {
                var orders = all(rows, "order");
                assertEquals(2, orders.size());
                assertTrue(((String) orders.getFirst().value("order")).startsWith("公平-A → 公平-B"));
                assertEquals(false, orders.getLast().value("fair"));
            }
            case "cas" -> {
                assertEquals(List.of(0, 0, 0, 1, 1, 1, 2, 2), rows.stream().map(r -> r.value("value")).toList());
                assertEquals(List.of(0, 0, 1), all(rows, "cas").stream().map(r -> r.value("expected")).toList());
                assertEquals(List.of(1, 1, 2), last.attempts().stream().map(a -> a.get("next")).toList());
                assertNull(last.value("expected")); // The controller never attempted CAS with the final value.
                assertEquals(List.of("success", "failure", "success"), last.attempts().stream().map(a -> a.get("result")).toList());
                assertEquals(1L, last.value("failures"));
                assertEquals(2L, last.value("successes"));
            }
            case "aba" -> {
                assertEquals(true, last.value("plainCAS"));
                assertEquals(false, last.value("stampedCAS"));
                assertEquals(2, last.value("version"));
            }
            case "atomic-integer" -> {
                assertEquals(1, last.value("plain"));
                assertEquals(2, last.value("atomic"));
            }
            case "volatile" -> assertEquals(42, last.value("received"));
            case "happens-before" -> assertEquals(42, last.value("value"));
            case "reordering" -> {
                var samples = all(rows, "sample");
                assertEquals(14, samples.size());
                for (Row sample : samples) {
                    assertEquals(sample.value("fields") + "-A", sample.event.get("actor"));
                    int count = Set.of("00", "01", "10", "11").stream().mapToInt(k -> (Integer) sample.value(k)).sum();
                    assertEquals(sample.value("rounds"), count);
                    if ("volatile".equals(sample.value("fields"))) assertEquals(0, sample.value("00"));
                }
                var results = all(rows, "result");
                assertEquals(List.of("普通", "volatile"), results.stream().map(r -> r.value("fields")).toList());
                for (Row row : results) {
                    int total = Set.of("00", "01", "10", "11").stream().mapToInt(key -> (Integer) row.value(key)).sum();
                    assertEquals(3072, total);
                    assertEquals(row.value("rounds"), total);
                }
                assertEquals("volatile", last.value("fields"));
                assertEquals(0, last.value("00")); // No assumption that the plain trial must exhibit 00.
            }
            case "aqs" -> {
                assertEquals("主线程", one(rows, "cas-failed").view().get("owner"));
                assertEquals(List.of(), one(rows, "cancel").view().get("queue"));
                assertEquals(List.of("等待者"), one(rows, "condition-wait").view().get("condition"));
                assertEquals(List.of(), one(rows, "signal").view().get("condition"));
                assertEquals(List.of("等待者"), one(rows, "signal").view().get("queue"));
                assertEquals("主线程", one(rows, "signal").view().get("owner"));
                assertEquals("等待者", one(rows, "resume").view().get("owner"));
                assertEquals(0, one(rows, "release").value("state"));
                assertEquals(List.of("读者-B"), one(rows, "shared-queue").view().get("queue"));
                assertEquals(0, one(rows, "shared-queue").value("state"));
                assertEquals("shared", last.value("mode"));
                assertEquals(2, last.value("state"));
            }
            case "condition" -> {
                assertEquals(1, one(rows, "await").value("condition"));
                assertEquals(1, one(rows, "signal").value("queued"));
                assertEquals(true, one(rows, "resume").value("held"));
                assertEquals(false, last.value("locked"));
            }
            case "lock-support" -> {
                assertEquals(true, one(rows, "parked").value("matchesBlocker"));
                assertEquals(true, last.value("pass"));
            }
            case "count-down-latch" -> {
                assertEquals(42, last.value("sum"));
                assertEquals(0L, last.value("count"));
            }
            case "cyclic-barrier" -> {
                assertEquals(2, all(rows, "trip").size());
                assertEquals(4, all(rows, "pass").size());
                assertEquals(false, last.value("broken"));
            }
            case "semaphore" -> {
                assertEquals(0, one(rows, "queued").value("available"));
                assertEquals(2, last.value("available"));
            }
            case "thread-local" -> {
                assertEquals(one(rows, "set").value("id"), one(rows, "stale").value("id"));
                assertEquals(one(rows, "set").value("value"), one(rows, "stale").value("value"));
                assertEquals("null", one(rows, "clean").value("value"));
            }
            case "completable-future" -> {
                assertEquals(50, last.value("sum"));
                assertEquals(-1, last.value("fallback"));
                assertEquals(true, last.value("exceptional"));
            }
            case "deadlock" -> {
                var cycle = one(rows, "cycle");
                assertEquals(true, cycle.value("cycle"));
                assertEquals("A", cycle.value("B 等待"));
                assertEquals("B", cycle.value("A 等待"));
                assertEquals(false, last.value("cycle"));
                assertEquals(false, last.value("leftLocked"));
                assertEquals(false, last.value("rightLocked"));
            }
            case "livelock" -> {
                assertEquals(5, all(rows, "yield").size());
                assertEquals(true, last.value("progress"));
            }
            case "starvation" -> {
                assertEquals(5, all(rows, "timeout").size());
                assertEquals(true, one(rows, "acquire").value("acquired"));
            }
            case "producer-consumer" -> {
                assertEquals(2, one(rows, "full").value("size"));
                assertEquals("WAITING", one(rows, "full").threads().get("生产者"));
                assertEquals("[1, 2, 3]", last.value("received"));
                assertEquals(0, last.value("size"));
            }
            case "virtual-thread" -> {
                assertEquals(4, all(rows, "virtual-start").size());
                assertTrue(all(rows, "virtual-start").stream().allMatch(row -> Boolean.TRUE.equals(row.value("virtual"))));
                assertEquals(4L, one(rows, "parked").value("waiting"));
                assertEquals(0L, last.value("alive"));
            }
            default -> fail(id);
        }
    }

    @Test
    void contentionInsideTheTraceSinkDoesNotCountAsBlockingOnGate() throws Exception {
        var sinkLock = new Object();
        var recording = new CountDownLatch(1);
        var observed = new AtomicReference<Thread>();
        var error = new AtomicReference<Throwable>();
        var rows = new ArrayList<Row>();
        var controller = Thread.ofPlatform().daemon().unstarted(() -> {
            try {
                ConcurrencyLab.run("thread-state", Map.of(), new Trace(event -> {
                    var row = new Row(event);
                    if ("RUNNABLE".equals(row.value("state"))) {
                        observed.set(Thread.currentThread());
                        recording.countDown();
                        synchronized (sinkLock) { rows.add(row); }
                    } else rows.add(row);
                }));
            } catch (Throwable ex) {
                error.set(ex);
            }
        });
        synchronized (sinkLock) {
            controller.start();
            assertTrue(recording.await(2, TimeUnit.SECONDS));
            long limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(1);
            while ((observed.get().getState() != Thread.State.BLOCKED || LockSupport.getBlocker(controller) == null)
                    && System.nanoTime() < limit) Thread.sleep(1);
            assertEquals(Thread.State.BLOCKED, observed.get().getState());
            // The observer must still be parked on the arrival signal, not accepting this BLOCKED.
            assertNotNull(LockSupport.getBlocker(controller));
        }
        controller.join(3000);
        assertFalse(controller.isAlive());
        assertNull(error.get());
        assertEquals(List.of("NEW", "RUNNABLE", "BLOCKED", "WAITING", "TIMED_WAITING", "TERMINATED"),
                rows.stream().map(r -> r.value("state")).toList());
    }

    @Test
    void refusesUnknownIdsAndParameters() {
        var trace = new Trace(event -> fail("不能运行未知实验或参数"));
        assertThrows(IllegalArgumentException.class, () -> ConcurrencyLab.run("script", Map.of(), trace));
        assertThrows(IllegalArgumentException.class, () -> ConcurrencyLab.run("cas", Map.of("threads", 100), trace));
    }

    @Test
    void interruptionCleansUpWaitingActors() throws Exception {
        CountDownLatch reached = new CountDownLatch(1);
        CountDownLatch proceed = new CountDownLatch(1);
        AtomicReference<Throwable> result = new AtomicReference<>();
        AtomicReference<Thread> worker = new AtomicReference<>();
        var controller = Thread.ofPlatform().daemon().start(() -> {
            try {
                ConcurrencyLab.run("starvation", Map.of(), new Trace(event -> {
                    if (!"timeout".equals(event.get("kind"))) return;
                    worker.set(Thread.currentThread());
                    reached.countDown();
                    try {
                        proceed.await(1, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }));
            } catch (Throwable error) {
                result.set(error);
            }
        });
        assertTrue(reached.await(2, TimeUnit.SECONDS));
        controller.interrupt();
        proceed.countDown();
        controller.join(2000);
        assertFalse(controller.isAlive());
        assertFalse(worker.get().isAlive());
        assertInstanceOf(InterruptedException.class, result.get());
    }

    private static List<Row> all(List<Row> rows, String kind) {
        return rows.stream().filter(r -> r.event.get("kind").equals(kind)).toList();
    }

    private static Row one(List<Row> rows, String kind) {
        var matches = all(rows, kind);
        assertEquals(1, matches.size(), kind);
        return matches.getFirst();
    }

    @SuppressWarnings("unchecked")
    private record Row(Map<String, Object> event) {
        Object value(String key) { return ((Map<String, Object>) event.get("vars")).get(key); }
        Map<String, String> threads() { return (Map<String, String>) event.get("threads"); }
        Map<String, Object> view() { return (Map<String, Object>) event.get("view"); }
        List<Map<String, Object>> attempts() { return (List<Map<String, Object>>) view().get("attempts"); }
    }
}
