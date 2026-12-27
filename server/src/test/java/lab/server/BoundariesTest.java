package lab.server;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

class BoundariesTest {
    @TempDir Path sandbox;

    @Test void validatesIdsAndOptionsBeforeStartingAnyProcess() {
        for (String id : List.of("", "/pool", "mark-sweep", "copying", "mark-compact", "../oom", "-Xmx4g"))
            assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse(id, Map.of()));
        assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse("bytecode", Map.of("source", "题".repeat(6000))));
        assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse("cas", Map.of("arg", "x")));
        assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse("pool", Map.of("corePoolSize", List.of(2))));
        assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse("hashmap", Map.of("hash", "2")));
        assertThrows(IllegalArgumentException.class, () -> ExperimentPlan.parse("bytecode", Map.of("source", "")));
        assertEquals("collections", ExperimentPlan.parse("hashmap", Map.of("hash", -1)).group());
    }

    @Test void childArgumentsAreFixedAndContainNoSource() {
        String source = "class Example { String secret = \"private-text\"; }";
        var normal = ExperimentPlan.parse("bytecode", Map.of("source", source)).command(sandbox);
        assertTrue(normal.contains("-Xmx128m"));
        assertFalse(normal.stream().anyMatch(x -> x.contains("private-text")));
        assertTrue(normal.contains("-XX:ActiveProcessorCount=4"));
        assertTrue(normal.contains("-Djavalab.worker=true"));
        assertTrue(ExperimentPlan.parse("oom", Map.of()).command(sandbox).contains("-Xmx32m"));
        assertTrue(ExperimentPlan.parse("stack-overflow", Map.of()).command(sandbox).contains("-Xss512k"));
    }

    @Test void parsesUptimeAndUnifiedLoggingUnitsWithoutAssumingEveryRowIsAPause() {
        var row = GcLog.parse("[0.107s][info][gc] GC(7) Pause Young (Normal) (G1 Evacuation Pause) 11M->808K(128M) 1.06ms");
        assertEquals(107d, (double)row.get("uptimeMs"), 0.0001);
        assertEquals(7, row.get("id"));
        assertEquals(11L * 1024 * 1024, row.get("before"));
        assertEquals(808L * 1024, row.get("after"));
        assertEquals(128L * 1024 * 1024, row.get("capacity"));
        assertEquals(1.06, row.get("pauseMs"));
        assertEquals(0.875, GcLog.parse("[1,907s][info][gc] GC(0) Pause Full 1M->0M(10M) 0,875ms").get("pauseMs"));
        assertEquals("[info] Using G1", GcLog.parse("[info] Using G1").get("raw"));
        assertFalse(GcLog.parse("[info] Using G1").containsKey("pauseMs"));
    }

    @Test void notebookPersistsUtf8AndRejectsOversizedAndUnknownEntries() throws Exception {
        var entry = new Notebook.Entry("CAS 的失败分支\n'\"? + 演示🙂", true);
        var db = new Notebook(sandbox);
        try {
            db.save("cas", entry);
            db.saveSettings(new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode().put("theme","dark"));
            assertThrows(ResponseStatusException.class, () -> db.save("bogus", entry));
            assertThrows(ResponseStatusException.class, () -> db.save("pool", new Notebook.Entry("记".repeat(12001), false)));
        } finally { db.close(); }
        var reopened = new Notebook(sandbox);
        try {
            assertEquals(Map.of("cas", entry), reopened.list());
            assertEquals("dark", reopened.settings().get("theme").asText());
            reopened.save("cas", new Notebook.Entry("修改", false));
            assertFalse(reopened.list().get("cas").favorite());
            assertEquals("修改", reopened.list().get("cas").note());
        } finally { reopened.close(); }
    }

    @Test void rejectsMissingAndInvalidSocketTokens() {
        var key = new SessionKey("abc".repeat(15));
        assertFalse(key.matches(null));
        assertFalse(key.matches("abc".repeat(14)));
        assertTrue(key.matches("abc".repeat(15)));
        assertThrows(IllegalStateException.class, () -> new SessionKey(""));
    }
}
