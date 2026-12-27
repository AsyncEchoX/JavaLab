import com.fasterxml.jackson.databind.ObjectMapper;
import lab.worker.ConcurrencyLab;
import lab.worker.Trace;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Repeatable unit-level snapshot check for a dedicated, heap-capped cloud test JVM.
 * Never linked into the desktop, server, or worker distributions.
 * Use scripts/stress.mjs to check actual WebSocket launches, limits and cancellation.
 */
final class ConcurrencySnapshots {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> SHORT = Set.of("reordering", "starvation", "lock-support");

    public static void main(String[] args) throws Exception {
        var ids = JSON.readTree(Files.readAllBytes(Path.of("catalog.json"))).get("concurrency");
        Map<String, Integer> runs = new TreeMap<>();
        for (int round = 0; round < 100; round++) {
            for (var entry : ids) {
                String id = entry.asText();
                if (round >= 10 && SHORT.contains(id)) continue;
                var trace = new Trace(event -> verify(id, event));
                try {
                    ConcurrencyLab.run(id, Map.of(), trace);
                } catch (Throwable failure) {
                    throw new AssertionError(id + " 第 " + (round + 1) + " 轮失败", failure);
                }
                runs.merge(id, 1, Integer::sum);
            }
        }
        System.out.println(runs);
        System.out.println("快照实验完成次数 " + runs.values().stream().mapToInt(Integer::intValue).sum());
    }

    private static void verify(String id, Map<String, Object> event) {
        try {
            byte[] bytes = JSON.writeValueAsBytes(event);
            var states = (Map<?, ?>) event.get("threads");
            var view = (Map<?, ?>) event.get("view");
            boolean consistent = switch (id) {
                case "thread-state" -> view.get("state").equals(states.get("观察对象"));
                case "aqs" -> switch ((String) event.get("kind")) {
                    case "condition-wait" -> List.of("等待者").equals(view.get("condition"));
                    case "signal" -> List.of("等待者").equals(view.get("queue"));
                    default -> true;
                };
                default -> true;
            };
            if (!consistent) throw new AssertionError(new String(bytes, StandardCharsets.UTF_8));
        } catch (Exception failure) {
            throw new AssertionError(failure);
        }
    }
}
