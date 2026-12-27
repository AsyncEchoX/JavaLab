package lab.server;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

@Timeout(40)
class RunnerTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    @TempDir Path scratch;

    private ExperimentRunner runner(int timeout) {
        return new ExperimentRunner(JSON, Path.of(System.getProperty("lab.worker")), scratch, timeout);
    }

    private void assertEmpty() throws IOException {
        try (var entries = Files.list(scratch)) { assertEquals(0, entries.count(), "实验临时目录未清空"); }
    }

    private record Result(List<JsonNode> events, List<JsonNode> samples, JsonNode env, JsonNode end) {}

    private Result run(ExperimentRunner runner, String id, Map<String,Object> options) {
        var events = new ArrayList<JsonNode>();
        var samples = new ArrayList<JsonNode>();
        var env = new AtomicReference<JsonNode>();
        var end = new AtomicReference<JsonNode>();
        runner.run(new ExperimentRunner.Ticket(), ExperimentPlan.parse(id, options), (kind,data) -> {
            JsonNode row = JSON.valueToTree(data);
            switch (kind) {
                case "event" -> events.add(row);
                case "sample" -> samples.add(row);
                case "environment" -> env.set(row);
                case "end" -> end.set(row);
            }
        });
        assertNotNull(end.get());
        return new Result(events,samples,env.get(),end.get());
    }

    @Test void survivesDestructiveExamplesAndReleasesAllTemporaryFiles() throws IOException {
        var manager = runner(ExperimentPlan.MAX_MS);
        try {
            for (String id : List.of("deadlock","oom","stack-overflow","cas")) {
                var out = run(manager,id,Map.of());
                assertEquals("completed",out.end.path("status").asText(),out.end.toString());
                assertEquals(out.events.size(),out.end.path("eventCount").asInt());
                assertTrue(out.events.size() >= 2);
                assertTrue(out.samples.size() >= 2);
                assertTrue(out.env.path("heapMaxBytes").asLong() <= (id.equals("oom") ? 32 : 128) * 1_048_576L);
                assertEquals(4,out.env.path("processors").asInt());
                assertEmpty();
            }
        } finally { manager.close(); }
    }

    @Test void deadlineIsEnforcedWithoutRelyingOnChildCooperation() throws IOException {
        var manager = runner(20);
        try {
            var out = run(manager, "pool", Map.of());
            assertEquals("timeout",out.end.path("status").asText(),out.end.toString());
            assertEmpty();
        } finally { manager.close(); }
    }

    @Test void explicitCancellationPreventsOverlapAndAllowsFreshLaunch() throws Exception {
        var manager = runner(ExperimentPlan.MAX_MS);
        var ticket = new ExperimentRunner.Ticket();
        var started = new CountDownLatch(1);
        var end = new AtomicReference<JsonNode>();
        try (var jobs = Executors.newVirtualThreadPerTaskExecutor()) {
            var job = jobs.submit(() -> manager.run(ticket,ExperimentPlan.parse("pool",Map.of("preset","slow")),
                    (type,data) -> {
                        if (type.equals("event")) started.countDown();
                        if (type.equals("end")) end.set(JSON.valueToTree(data));
                    }));
            assertTrue(started.await(12,TimeUnit.SECONDS));
            assertEquals("busy",run(manager,"cas",Map.of()).end.path("status").asText());
            ticket.cancel();
            job.get(6,TimeUnit.SECONDS);
            assertEquals("cancelled",end.get().path("status").asText());
            assertEmpty();
            var invalid = run(manager,"pool", Map.of("corePoolSize",5));
            assertEquals("failed",invalid.end.path("status").asText());
            assertTrue(invalid.end.path("error").asText().contains("corePoolSize"));
            var normal = run(manager,"thread-state", Map.of());
            assertEquals("completed",normal.end.path("status").asText());
            assertEquals(6,normal.events.size());
            assertEmpty();
        } finally { manager.close(); }
    }

    @Test void offlineSourceReadsOnlyJdkJavaBaseSources() throws IOException {
        var reader = new RuntimeSource();
        assertTrue(reader.source("java/util/HashMap.java").get("source").contains("class HashMap"));
        assertThrows(ResponseStatusException.class, () -> reader.source("../../etc/passwd"));
        assertThrows(ResponseStatusException.class, () -> reader.source("java/util/nonexistent.java"));
    }

    @Test void shutdownWaitsForCleanupAndClosesAdmission() throws Exception {
        var manager = runner(ExperimentPlan.MAX_MS);
        var firstEvent = new CountDownLatch(1);
        var status = new AtomicReference<String>();
        try (var jobs = Executors.newVirtualThreadPerTaskExecutor()) {
            var job = jobs.submit(() -> manager.run(new ExperimentRunner.Ticket(),
                ExperimentPlan.parse("pool", Map.of("preset", "slow")), (type, data) -> {
                    if (type.equals("event")) firstEvent.countDown();
                    if (type.equals("end")) status.set(JSON.valueToTree(data).path("status").asText());
                }));
            assertTrue(firstEvent.await(10, TimeUnit.SECONDS));
            manager.close();
            assertEmpty(); // Check before joining the socket runner.
            assertEquals("busy",run(manager,"cas",Map.of()).end().path("status").asText());
            job.get(5, TimeUnit.SECONDS);
            assertEquals("cancelled",status.get());
        } finally { manager.close(); }
    }
}
