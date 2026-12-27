package lab.worker;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.tree.ClassNode;
import org.openjdk.jol.info.ClassLayout;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

@Timeout(25)
class JvmLabTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir Path dir;

    /** Separate classpath and process. The JUnit host never runs a destructive example. */
    public static final class Probe {
        public static void main(String[] args) throws Exception {
            var rows = new ArrayList<Map<String, Object>>();
            JvmLab.run(args[0], Map.of(), new Trace(rows::add));
            new ObjectMapper().writeValue(Path.of("events.json").toFile(), rows);
        }
    }

    private JsonNode fork(String id, String... fixedFlags) throws Exception {
        var paths = new LinkedHashSet<String>();
        for (Class<?> type : List.of(Probe.class, JvmLab.class, ObjectMapper.class, JsonFactory.class, JsonProperty.class,
                ClassReader.class, ClassNode.class, ClassLayout.class)) {
            paths.add(Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI()).toString());
        }
        String java = Path.of(System.getProperty("java.home"), "bin",
                System.getProperty("os.name").startsWith("Windows") ? "java.exe" : "java").toString();
        var command = new ArrayList<>(List.of(java, "-Djavalab.worker=true", "--add-modules=jdk.jdeps",
                "-XX:ActiveProcessorCount=4", "-XX:+UseG1GC", "-Xms16m", id.equals("oom") ? "-Xmx32m" : "-Xmx128m",
                "-Djava.io.tmpdir=.", "-Dfile.encoding=UTF-8", "-XX:MaxMetaspaceSize=96m"));
        if (id.equals("stack-overflow")) command.add("-Xss512k");
        command.addAll(List.of(fixedFlags));
        command.addAll(List.of("-cp", String.join(File.pathSeparator, paths), Probe.class.getName(), id));
        var log = dir.resolve("child.log");
        Process child = new ProcessBuilder(command).directory(dir.toFile()).redirectErrorStream(true)
                .redirectOutput(log.toFile()).start();
        try {
            assertTrue(child.waitFor(15, TimeUnit.SECONDS), "child timeout " + id);
            assertEquals(0, child.exitValue(), Files.readString(log));
        } finally {
            if (child.isAlive()) child.destroyForcibly().waitFor(2, TimeUnit.SECONDS);
        }
        try (Stream<Path> files = Files.list(dir)) {
            assertFalse(files.anyMatch(f -> f.toString().endsWith(".jfr") || f.toString().endsWith(".class")));
        }
        var events = dir.resolve("events.json");
        assertTrue(Files.size(events) < 8 * 1024 * 1024);
        var data = JSON.readTree(events.toFile());
        assertTrue(data.size() >= 3 && data.size() <= Trace.EVENT_LIMIT);
        double time = 0;
        for (int i = 0; i < data.size(); i++) {
            var event = data.get(i);
            assertEquals(i + 1, event.get("seq").asInt());
            assertTrue(event.get("atMs").asDouble() >= time);
            time = event.get("atMs").asDouble();
            assertFalse(event.get("message").asText().isBlank());
            assertTrue(event.get("threads").has("main"));
            assertTrue(JSON.writeValueAsBytes(event).length < 256 * 1024);
        }
        return data;
    }

    private static JsonNode find(JsonNode events, String kind) {
        for (var event : events) if (event.get("kind").asText().equals(kind)) return event;
        throw new AssertionError("Missing " + kind);
    }

    @Test void hostRefusesDestructiveAndSimulationOnlyIds() {
        var t = new Trace(e -> fail());
        assertThrows(IllegalStateException.class, () -> JvmLab.run("oom", Map.of(), t));
        assertThrows(IllegalStateException.class, () -> JvmLab.run("stack-overflow", Map.of(), t));
        assertThrows(IllegalArgumentException.class, () -> JvmLab.run("mark-sweep", Map.of(), t));
    }

    @ParameterizedTest
    @ValueSource(strings = {"java-run", "class-loading", "delegation", "bytecode",
            "stack-frame", "locals", "operand-stack", "method-call"})
    void compilationAndLoading(String id) throws Exception {
        var events = fork(id);
        var last = events.get(events.size() - 1);
        switch (id) {
            case "java-run" -> assertEquals(42, last.at("/vars/result").asInt());
            case "class-loading" -> {
                assertEquals(0, find(events, "load").at("/vars/initializations").intValue());
                assertEquals(0, find(events, "link-request").at("/vars/initializations").intValue());
                assertEquals(1, last.at("/vars/initializations").asInt());
            }
            case "delegation" -> {
                assertFalse(events.get(0).at("/vars/childLookup").asBoolean());
                assertTrue(events.get(3).at("/vars/childLookup").asBoolean());
                assertFalse(last.at("/vars/childLookup").asBoolean());
                assertEquals(1, last.at("/vars/findCalls").asInt());
            }
            default -> {
                assertEquals("model-complete", last.get("kind").asText());
                assertEquals(Map.of("bytecode", 14, "stack-frame", 7, "locals", 11, "operand-stack", 40, "method-call", 25)
                        .get(id).intValue(), last.at("/vars/result").intValue());
                if (id.equals("locals")) {
                    var table = find(events, "code-index").at("/view/program/methods/1/table");
                    Map<String, Integer> names = new HashMap<>();
                    for (var item : table) names.put(item.get("name").asText(), item.get("slot").intValue());
                    assertEquals(1, names.get("first"));
                    assertEquals(names.get("first"), names.get("second"));
                }
            }
        }
    }

    @Test void realStackWalkerTracksCallersAndReturns() throws Exception {
        var events = fork("jvm-stack");
        var deepest = find(events, "frame-return");
        assertEquals(4, deepest.at("/view/frames").size());
        for (int i = 0; i < 4; i++) {
            var frame = deepest.at("/view/frames/" + i);
            assertEquals(i + 1, frame.get("n").asInt());
            assertTrue(frame.get("bci").asInt() >= 0);
        }
        var end = find(events, "stack-empty");
        assertEquals(0, end.at("/view/frames").size());
        assertEquals(10, end.at("/vars/result").asInt());
    }

    @ParameterizedTest
    @ValueSource(strings = {"object-create", "object-layout", "references", "reachability", "gc-roots", "reference-types"})
    void observationsRespectReachabilityAndLayout(String id) throws Exception {
        var data = fork(id);
        var end = data.get(data.size() - 1);
        switch (id) {
            case "object-create" -> {
                assertEquals(0, data.get(0).at("/vars/points").asInt());
                assertEquals(21, end.at("/vars/points").asInt());
                assertEquals(data.get(0).at("/vars/identityHash"), end.at("/vars/identityHash"));
            }
            case "object-layout" -> {
                int nextOffset = 0;
                for (var region : end.at("/view/regions")) {
                    assertEquals(nextOffset, region.get("offset").asInt());
                    nextOffset += region.get("bytes").asInt();
                }
                assertTrue(nextOffset > 0);
                assertEquals(end.at("/vars/shallowBytes").asInt(), nextOffset);
            }
            case "references" -> {
                assertTrue(data.get(0).at("/vars/a == b").asBoolean());
                assertEquals(8, data.get(1).at("/vars/a.value").asInt());
                assertFalse(end.at("/vars/a == b").asBoolean());
            }
            case "reachability", "gc-roots" -> {
                assertFalse(data.get(1).at("/vars/weakCleared").asBoolean());
                if (id.equals("gc-roots")) {
                    assertEquals(2, data.get(0).at("/vars/strongPaths").asInt());
                    assertEquals(1, data.get(2).at("/vars/strongPaths").asInt());
                    assertFalse(data.get(2).at("/vars/weakCleared").asBoolean(), "reachabilityFence 后置保活");
                    assertEquals(0, end.at("/vars/strongPaths").asInt());
                    for (var frame : data) {
                        int strong = 0;
                        boolean weak = false, notification = false;
                        for (var edge : frame.at("/view/edges")) {
                            switch (edge.get("kind").asText()) {
                                case "strong" -> strong++;
                                case "weak" -> weak = true;
                                case "queue" -> notification = true;
                            }
                        }
                        assertEquals(strong, frame.at("/vars/strongPaths").intValue());
                        assertEquals(!weak, frame.at("/vars/weakCleared").booleanValue());
                        assertEquals(notification, frame.at("/vars/dequeued").booleanValue());
                    }
                }
                // Explicit collection may be disabled. Never require a successful reclamation.
                if (end.at("/vars/dequeued").asBoolean()) assertTrue(end.at("/vars/weakCleared").asBoolean());
            }
            case "reference-types" -> {
                assertEquals("null", data.get(0).at("/vars/phantom.get()").asText());
                assertEquals("强可达", end.at("/vars/强引用").asText());
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"gc-roots", "reachability"})
    void referenceObservationIsConsistentWhenExplicitGcIsDisabled(String id) throws Exception {
        var data = fork(id, "-XX:+DisableExplicitGC");
        var end = data.get(data.size() - 1);
        boolean cleared = end.at("/vars/weakCleared").booleanValue();
        boolean dequeued = end.at("/vars/dequeued").booleanValue();
        if (dequeued) assertTrue(cleared);
        // Disabling System.gc does not preclude a natural collection. The observable
        // guarantee is agreement between the displayed result and the observation.
        String detail = end.path("message").textValue();
        if (!cleared) assertTrue(detail.contains("未观测到"));
        if (cleared && !dequeued) assertTrue(detail.contains("通知"));
        assertFalse(data.get(1).at("/vars/weakCleared").asBoolean());
    }

    @ParameterizedTest
    @ValueSource(strings = {"runtime-areas", "memory-leak", "generational", "g1", "jit", "oom", "stack-overflow"})
    void diagnosticsAndRecovery(String id) throws Exception {
        var data = fork(id);
        var end = data.get(data.size() - 1);
        switch (id) {
            case "g1", "jit" -> {
                assertEquals("jfr", end.get("kind").asText());
                var rows = end.at("/view/events");
                assertEquals(end.at("/vars/displayed").asInt(), rows.size());
                assertEquals(Math.min(100, end.at("/vars/recorded").intValue()), rows.size());
                if (id.equals("g1")) assertTrue(rows.size() > 0);
                assertEquals(id.equals("g1") ? "latest" : "hot-first", end.at("/vars/selection").textValue());
                var previous = Instant.MIN;
                int attempts = 0, success = 0;
                for (var row : rows) {
                    assertTrue(row.get("durationMs").asDouble() >= 0);
                    assertTrue(row.get("name").asText().startsWith("jdk."));
                    var when = Instant.parse(row.get("start").asText());
                    assertFalse(when.isBefore(previous));
                    previous = when;
                    String detail = row.path("detail").asText();
                    if (id.equals("jit")) {
                        assertEquals("jdk.Compilation", row.path("name").asText());
                        assertTrue(detail.contains(" · 编译成功 · ") || detail.contains(" · 编译失败 · "), detail);
                        if (detail.startsWith("lab.worker.JvmDiagnostics.hot · ")) {
                            attempts++;
                            if (detail.contains(" · 编译成功 · ")) success++;
                        }
                    } else assertTrue(detail.startsWith("GC #"));
                }
                if (id.equals("jit")) {
                    int total = end.at("/vars/hotCompilations").intValue();
                    assertEquals(Math.min(total, 100), attempts);
                    if (total <= 100) assertEquals(success, end.at("/vars/hotSucceeded").intValue());
                }
            }
            case "oom" -> {
                assertEquals("OutOfMemoryError", find(data, "oom-caught").at("/vars/error").asText());
                assertEquals("oom-recovered", end.get("kind").asText());
            }
            case "stack-overflow" -> {
                assertTrue(find(data, "stack-overflow").at("/vars/depth").asInt() > 0);
                assertEquals("stack-recovered", end.get("kind").asText());
            }
            default -> {
                assertTrue(end.at("/view/pools").size() > 0);
                assertTrue(end.at("/vars/heapUsed").asLong() > 0);
                assertTrue(end.at("/vars/threads").asInt() > 0);
                if (id.equals("memory-leak")) assertEquals(0, end.at("/vars/cacheSize").asInt());
            }
        }
    }
}
