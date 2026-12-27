package lab.server;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.*;

/** Only IDs and typed experiment parameters are accepted. JVM flags and class names never come from the client. */
record ExperimentPlan(String id, String group, Map<String, Object> options) {
    static final int MAX_MS = 15_000;
    static final int MAX_WORKERS = 4;
    static final int OUTPUT_BYTES = 8 * 1024 * 1024;
    static final int LINE_BYTES = 256 * 1024;
    private static final Map<String, String> CATALOG = loadCatalog();

    private static Map<String, String> loadCatalog() {
        try (var stream = Objects.requireNonNull(ExperimentPlan.class.getResourceAsStream("/catalog.json"))) {
            Map<String, List<String>> categories = new ObjectMapper().readValue(stream, new TypeReference<>() {});
            var map = new HashMap<String, String>();
            categories.forEach((group, ids) -> ids.forEach(id -> {
                if (map.put(id, group) != null) throw new IllegalStateException("重复实验编号 " + id);
            }));
            return Map.copyOf(map);
        } catch (IOException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    static boolean known(String id) { return id != null && CATALOG.containsKey(id); }

    static ExperimentPlan parse(String id, Map<String, Object> args) {
        if (id == null || !CATALOG.containsKey(id)) throw new IllegalArgumentException("未识别的实验");
        String group = CATALOG.get(id);
        if ("simulation".equals(group)) throw new IllegalArgumentException("该算法为教学模型，请选择原理模拟");
        if (args == null) args = Map.of();
        if (args.size() > 16) throw new IllegalArgumentException("参数过多");
        for (var entry : args.entrySet()) {
            String key = entry.getKey();
            Object value = entry.getValue();
            boolean valid = switch (group) {
                case "pool" -> key.length() < 32 &&
                    (value instanceof Integer || value instanceof Boolean || value instanceof String s && s.length() <= 40);
                case "collections" -> Set.of("count", "index", "value", "capacity", "hash", "key", "limit", "descending").contains(key)
                    && value instanceof Integer;
                case "jvm" -> id.equals("bytecode") && "source".equals(key) && value instanceof String s
                    && !s.isBlank() && s.getBytes(StandardCharsets.UTF_8).length <= 16_384;
                default -> false;
            };
            if (!valid) throw new IllegalArgumentException("参数不正确，Java 输入限 16 KiB");
        }
        return new ExperimentPlan(id, group, Map.copyOf(args));
    }

    int heapMb() { return id.equals("oom") ? 32 : 128; }

    List<String> command(Path lib) {
        var cmd = new ArrayList<>(List.of(jdkTool("java"),
            "-Xms16m", "-Xmx" + heapMb() + "m", "-XX:MaxMetaspaceSize=96m",
            "-XX:MaxDirectMemorySize=32m", "-XX:ActiveProcessorCount=" + MAX_WORKERS,
            "-XX:+UseG1GC", "-XX:ParallelGCThreads=2", "-XX:ConcGCThreads=1",
            "-Djava.util.concurrent.ForkJoinPool.common.parallelism=2",
            "-Djdk.virtualThreadScheduler.parallelism=2", "-Djdk.virtualThreadScheduler.maxPoolSize=4",
            "-Xlog:gc:file=gc.log:uptime,level,tags:filecount=1,filesize=512k",
            "-Djavalab.worker=true", "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8", "-Djava.io.tmpdir=.",
            "--add-modules=jdk.jdeps", "--add-opens=java.base/java.util=ALL-UNNAMED",
            "--add-opens=java.base/java.util.concurrent=ALL-UNNAMED"));
        if (id.equals("stack-overflow")) cmd.add("-Xss512k");
        cmd.addAll(List.of("-cp", lib.toAbsolutePath() + java.io.File.separator + "*",
                           "lab.worker.WorkerMain", group, id));
        return cmd;
    }

    static String jdkTool(String tool) {
        boolean windows = System.getProperty("os.name").startsWith("Windows");
        // Preserve the ASCII launcher alias supplied by Electron on non-ANSI Windows paths.
        String home = System.getProperty("lab.runtime", System.getProperty("java.home"));
        return Path.of(home, "bin", tool + (windows ? ".exe" : "")).toString();
    }
}
