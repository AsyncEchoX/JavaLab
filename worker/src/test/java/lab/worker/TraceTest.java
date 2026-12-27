package lab.worker;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

class TraceTest {
    @Test void concurrentEmissionsHaveContiguousEventNumbersAndMonotonicTime() throws Exception {
        var events = new ArrayList<Map<String, Object>>();
        var trace = new Trace(events::add);
        try (var pool = Executors.newFixedThreadPool(4)) {
            for (int n = 0; n < 400; n++)
                pool.execute(() -> trace.event("test", "测试", "同时写入", 1, Map.of()));
        }
        assertEquals(400, events.size());
        double last = 0;
        for (int i = 0; i < events.size(); i++) {
            var event = events.get(i);
            assertEquals(i + 1, event.get("seq"));
            assertTrue((double) event.get("atMs") >= last);
            last = (double) event.get("atMs");
            assertTrue(((Map<?, ?>) event.get("threads")).containsValue("RUNNABLE"));
        }
    }

    @Test void boundsTraceLengthAndCopiesSnapshot() {
        var events = new ArrayList<Map<String, Object>>();
        var trace = new Trace(events::add);
        var vars = new HashMap<>(Map.of("x", 3));
        for (int i = 0; i < Trace.EVENT_LIMIT; i++) trace.event("test", "测试", "事件", 0, vars);
        vars.clear();
        assertEquals(Map.of("x", 3), events.getFirst().get("vars"));
        assertThrows(IllegalStateException.class, () -> trace.event("test", "测试", "事件", 0, vars));
    }
}
