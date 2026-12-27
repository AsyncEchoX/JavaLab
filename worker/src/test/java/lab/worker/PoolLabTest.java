package lab.worker;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

@Timeout(15)
class PoolLabTest {
    @ParameterizedTest
    @ValueSource(strings = {"burst", "slow", "saturation", "exception", "shutdown"})
    void defaultsRespectBoundaries(String preset) throws Exception {
        var run = run(Map.of("preset", preset));
        var last = run.getLast();
        assertEquals("terminated", last.kind());
        assertEquals(0, last.number("poolSize"));
        assertEquals(0, last.number("active"));
        assertEquals(0, last.number("queued"));
        assertTrue(last.flag("shutdown"));
        assertTrue(last.decimal("throughput") > 0);
        assertTrue(last.decimal("avgWaitMs") >= 0);
        assertEquals(last.number("taskCount"), last.number("submitted"));
        assertEquals(last.number("taskCount"), last.number("completed") + last.number("dropped"));
        assertTrue(kinds(run).containsAll(List.of("pool-open", "create", "submit", "start", "complete",
                "shutdown", "drain", "retire", "terminated")));
        assertEquals(preset.equals("shutdown") ? 20 : 25,
                run.stream().filter(r -> r.kind().equals("shutdown")).findFirst().orElseThrow().event.get("line"));
        if (preset.equals("exception")) {
            assertEquals(List.of(1), last.ids("failed"));
            assertTrue(kinds(run).contains("fail"));
        } else {
            assertEquals(0, last.number("failed"));
        }
        if (preset.equals("shutdown")) {
            assertEquals(List.of(6, 7, 8, 9, 10), last.ids("dropped"));
            assertEquals(5, last.number("completed"));
        }
        if (preset.equals("saturation")) {
            assertTrue(kinds(run).contains("caller-runs"));
            assertEquals(0, last.number("dropped"));
            assertTrue(last.number("rejected") > 0);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"CallerRunsPolicy", "DiscardOldestPolicy", "AbortPolicy", "DiscardPolicy"})
    void realPoliciesDifferWhenQueueFills(String policy) throws Exception {
        var run = run(Map.of("corePoolSize", 1, "maximumPoolSize", 1, "queueCapacity", 1,
                "rejectionPolicy", policy, "submitInterval", 0, "taskDuration", 300, "taskCount", 3));
        var last = run.getLast();
        assertTrue(kinds(run).containsAll(List.of("enqueue", "dequeue", "reject", "reuse")));
        assertEquals(List.of(3), last.ids("rejected"));
        run.stream().filter(r -> r.kind().equals("drop")).forEach(r ->
                assertEquals(policy.equals("AbortPolicy") ? 19 : 7, r.event.get("line")));
        assertEquals(switch (policy) {
            case "CallerRunsPolicy" -> List.of();
            case "DiscardOldestPolicy" -> List.of(2);
            default -> List.of(3);
        }, last.ids("dropped"));
        if (policy.equals("CallerRunsPolicy")) {
            assertTrue(run.stream().anyMatch(row -> Integer.valueOf(3).equals(row.view().get("callerTask"))));
            assertEquals(3, last.number("completed"));
        } else {
            assertEquals(2, last.number("completed"));
        }
        assertTrue(last.decimal("avgWaitMs") >= 90);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ArrayBlockingQueue", "LinkedBlockingQueue", "SynchronousQueue"})
    void actualIdleRetirementAndQueueSemantics(String queue) throws Exception {
        var run = run(Map.of("corePoolSize", 1, "maximumPoolSize", 1, "queueType", queue,
                "allowCoreThreadTimeOut", true, "keepAliveTime", 50, "submitInterval", 0,
                "taskDuration", 200, "taskCount", 2));
        var last = run.getLast();
        assertEquals(0, run.stream().filter(row -> row.kind().equals("shutdown")).findFirst().orElseThrow().number("poolSize"));
        assertTrue(run.stream().anyMatch(row -> row.kind().equals("retire") && !row.flag("shutdown")));
        if (queue.equals("SynchronousQueue")) {
            assertTrue(run.stream().allMatch(row -> row.number("queued") == 0));
            assertEquals(1, last.number("rejected"));
        } else {
            assertEquals(0, last.number("rejected"));
            assertEquals(2, last.number("completed"));
            assertTrue(kinds(run).contains("reuse"));
        }
    }

    @Test
    void zeroCoreCanStartWorkerFromQueue() throws Exception {
        var run = run(Map.of("corePoolSize", 0, "maximumPoolSize", 1, "keepAliveTime", 0,
                "taskDuration", 20, "taskCount", 1));
        var sequence = kinds(run);
        assertTrue(sequence.indexOf("enqueue") < sequence.indexOf("create"));
        assertEquals(List.of(1), run.getLast().ids("completed"));
    }

    @Test
    void validateOptionsBeforeStartingAnything() {
        for (Map<String, ?> bad : List.of(
                Map.of("corePoolSize", -1), Map.of("maximumPoolSize", 5),
                Map.of("queueCapacity", 1.5), Map.of("submitInterval", "1"), Map.of("preset", "unknown"),
                Map.of("queueType", "SynchronousQueue", "rejectionPolicy", "DiscardOldestPolicy"),
                Map.of("allowCoreThreadTimeOut", true, "keepAliveTime", 0),
                Map.of("corePoolSize", 3, "maximumPoolSize", 2),
                Map.of("taskDuration", 1000, "taskCount", 32), Map.of("alien", 1),
                Map.of("queueType", "PriorityBlockingQueue"), Map.of("rejectionPolicy", "run-something"))) {
            Trace trace = new Trace(event -> fail("无效参数不应启动实验"));
            assertThrows(IllegalArgumentException.class, () -> PoolLab.run("pool", Map.copyOf(bad), trace), bad.toString());
        }
    }

    @Test
    void cancellingControllerStopsItsWholePool() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        AtomicReference<Throwable> error = new AtomicReference<>();
        Thread controller = Thread.ofPlatform().daemon().start(() -> {
            try {
                PoolLab.run("pool", Map.of("taskDuration", 1000, "taskCount", 4), new Trace(e -> {
                    if (e.get("kind").equals("start")) started.countDown();
                }));
            } catch (Throwable ex) {
                error.set(ex);
            }
        });
        assertTrue(started.await(4, TimeUnit.SECONDS));
        controller.interrupt();
        controller.join(2500);
        assertFalse(controller.isAlive());
        assertInstanceOf(InterruptedException.class, error.get());
        assertFalse(Thread.getAllStackTraces().keySet().stream().anyMatch(t -> t.getName().matches("W-[0-9]+")));
    }

    private static List<String> kinds(List<Row> events) {
        return events.stream().map(Row::kind).toList();
    }

    private static List<Row> run(Map<String, Object> options) throws Exception {
        var events = new ArrayList<Row>();
        PoolLab.run("pool", options, new Trace(event -> events.add(new Row(event))));
        assertFalse(events.isEmpty());
        double previousTime = -1;
        int previousCompleted = 0;
        for (Row row : events) {
            Map<?, ?> threads = (Map<?, ?>) row.event.get("threads");
            assertEquals("RUNNABLE", threads.get(row.event.get("actor")));
            if (row.kind().equals("create")) {
                var slots = (List<?>) row.view().get("workers");
                var newest = (Map<?, ?>) slots.getLast();
                assertEquals("NEW", newest.get("state"));
                assertEquals("NEW", threads.get(newest.get("name")));
            }
            assertTrue(row.number("active") <= row.number("max"));
            assertTrue(row.number("queued") <= row.number("queueCapacity"));
            assertEquals(row.number("queued"), row.ids("queue").size());
            assertEquals(row.number("completed"), row.ids("completed").size());
            assertTrue(row.number("completed") >= previousCompleted);
            previousCompleted = row.number("completed");
            assertTrue(row.time() >= previousTime);
            previousTime = row.time();
        }
        var last = events.getLast();
        Set<Integer> all = new HashSet<>(last.ids("dropped"));
        all.addAll(last.ids("completed"));
        assertEquals(last.number("taskCount"), all.size());
        assertEquals(last.number("taskCount"), last.number("completed") + last.number("dropped"));
        return events;
    }

    @SuppressWarnings("unchecked")
    private record Row(Map<String, Object> event) {
        String kind() { return (String) event.get("kind"); }
        double time() { return (Double) event.get("atMs"); }
        Map<String, Object> view() { return (Map<String, Object>) event.get("view"); }
        Map<String, Object> vars() { return (Map<String, Object>) event.get("vars"); }
        int number(String key) { return (Integer) vars().get(key); }
        double decimal(String key) { return ((Number) vars().get(key)).doubleValue(); }
        boolean flag(String key) { return (Boolean) view().get(key); }
        List<Integer> ids(String key) { return (List<Integer>) view().get(key); }
    }
}
