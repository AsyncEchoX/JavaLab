package lab.worker;

import jdk.jfr.FlightRecorder;
import jdk.jfr.Recording;
import jdk.jfr.consumer.RecordedEvent;
import jdk.jfr.consumer.RecordedMethod;
import jdk.jfr.consumer.RecordingFile;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.ref.Reference;
import java.nio.file.Files;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/** Low-power observations of the child VM. Pool snapshots are sequential, not atomic. */
final class JvmDiagnostics {
    private static final int KiB = 1024;
    private static final int MiB = 1024 * KiB;
    private static final List<byte[]> CACHE = new ArrayList<>();
    private static final List<String> GC_EVENTS = List.of("jdk.GarbageCollection", "jdk.GCHeapSummary",
            "jdk.G1HeapSummary", "jdk.G1GarbageCollection", "jdk.GCPhasePause");
    private static final int MAX_JFR_ROWS = 100;
    private static volatile int checksum;

    record Pool(String name, String area, long used, long committed, long max) {}
    record Collector(String name, long count, long timeMs) {}
    record JfrRow(String name, String start, double durationMs, String detail) {}

    static void run(String id, Trace t) throws Exception {
        switch (id) {
            case "runtime-areas" -> runtime(t);
            case "memory-leak" -> retention(t);
            case "generational" -> allocation(t, false);
            case "g1" -> record(t, false);
            case "jit" -> record(t, true);
            default -> throw new IllegalArgumentException(id);
        }
    }

    private static void sample(Trace t, String kind, String message, int line, Map<String, ?> extra) {
        var memory = ManagementFactory.getMemoryMXBean();
        var heap = memory.getHeapMemoryUsage();
        var nonHeap = memory.getNonHeapMemoryUsage();
        var threads = ManagementFactory.getThreadMXBean();
        var vars = new LinkedHashMap<String, Object>(extra);
        vars.put("heapUsed", heap.getUsed());
        vars.put("heapCommitted", heap.getCommitted());
        vars.put("heapMax", heap.getMax());
        vars.put("nonHeapUsed", nonHeap.getUsed());
        vars.put("threads", threads.getThreadCount());
        vars.put("classes", ManagementFactory.getClassLoadingMXBean().getLoadedClassCount());
        var pools = new ArrayList<Pool>();
        for (var pool : ManagementFactory.getMemoryPoolMXBeans()) {
            var usage = pool.getUsage();
            if (usage != null) pools.add(new Pool(pool.getName(), pool.getType().name(),
                    usage.getUsed(), usage.getCommitted(), usage.getMax()));
        }
        var collectors = ManagementFactory.getGarbageCollectorMXBeans().stream().map(gc ->
                new Collector(gc.getName(), gc.getCollectionCount(), gc.getCollectionTime())).toList();
        t.event(kind, "MXBean", message, line, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "memory", "pools", pools, "collectors", collectors));
    }

    private static void runtime(Trace t) throws InterruptedException {
        sample(t, "runtime-start", "读取堆、非堆、类和平台线程计数，非堆不包含所有本机内存", 4, Map.of());
        var keep = new byte[12][];
        for (int i = 0; i < keep.length; i++) {
            keep[i] = new byte[384 * KiB];
            if ((i + 1) % 3 == 0) sample(t, "runtime-allocation", "保留 " + (i + 1) + " 个 byte[]，对照已用堆与已提交堆",
                    7, Map.of("payloadBytes", (i + 1) * 384 * KiB));
            Thread.sleep(60);
        }
        Reference.reachabilityFence(keep);
        Arrays.fill(keep, null);
        System.gc();
        sample(t, "runtime-release", "清空数组中的引用并请求 GC，已提交内存可能仍然保留", 10, Map.of("payloadBytes", 0));
    }

    private static void retention(Trace t) throws InterruptedException {
        try {
            sample(t, "cache-empty", "静态缓存初始为空", 3, Map.of("cacheSize", CACHE.size()));
            for (int i = 0; i < 8; i++) {
                for (int j = 0; j < 4; j++) CACHE.add(new byte[256 * KiB]);
                if (i == 3 || i == 7) System.gc();
                sample(t, "cache-grow", "缓存仍强持有 " + CACHE.size() + " 项" + (i == 3 || i == 7 ? "，已请求 GC" : ""),
                        i == 3 || i == 7 ? 7 : 6,
                        Map.of("cacheSize", CACHE.size(), "payloadBytes", CACHE.size() * 256 * KiB));
                Thread.sleep(85);
            }
        } finally {
            CACHE.clear();
        }
        sample(t, "cache-clear", "清空缓存后，业务可达的载荷字节数归零", 9, Map.of("cacheSize", 0, "payloadBytes", 0));
        System.gc();
        sample(t, "cache-after", "请求 GC 后读取堆占用，数值也包含实验框架", 10, Map.of("cacheSize", 0, "payloadBytes", 0));
    }

    private static void allocation(Trace t, boolean g1) throws InterruptedException {
        final int rounds = 10, count = 48, bytes = 96 * KiB;
        var keep = new byte[rounds][];
        sample(t, "gc-start", "记录收集器和可用内存池，不能从池使用量判断单个对象的位置", 3, Map.of("round", 0));
        for (int round = 0; round < rounds; round++) {
            var batch = new byte[count][];
            for (int i = 0; i < count; i++) batch[i] = new byte[bytes];
            keep[round] = batch[0];
            sample(t, "gc-batch", "第 " + (round + 1) + " 批分配后取样，下一轮仅保留其中一个数组", 7,
                    Map.of("round", round + 1, "batchBytes", bytes * count, "retainedBytes", bytes * (round + 1)));
            Reference.reachabilityFence(batch);
            Thread.sleep(48);
        }
        System.gc();
        sample(t, "gc-request", "已请求一次显式 GC。" + (g1 ? "对照 JFR 的 cause 和 GC 日志" : "留意幸存区与老年代池的变化"),
                9, Map.of("round", rounds, "retainedBytes", bytes * rounds));
        Reference.reachabilityFence(keep);
    }

    static void heapLimit(Trace t) {
        long max = Runtime.getRuntime().maxMemory();
        if (!Boolean.getBoolean("javalab.worker") || max > 48L * MiB)
            throw new IllegalStateException("OOM 仅允许在堆上限不超过 48 MiB 的子 JVM 中运行");
        final int block = 256 * KiB;
        byte[][] held = new byte[256][];
        int count = 0;
        sample(t, "oom-start", "保留 256 KiB 数组直到抛出异常，最多尝试 256 次", 3, Map.of("blocks", 0));
        // Avoid allocating logs or stack traces at the limit. Release every block before
        // using Jackson, MXBeans, or string concatenation in the recovery path.
        OutOfMemoryError failure = null;
        try {
            while (count < held.length) {
                held[count] = new byte[block];
                count++;
                if (count == 16 || count == 40)
                    sample(t, "oom-grow", "已保留 " + count + " 个数组，接近上限后停止中途日志", 6,
                            Map.of("blocks", count, "payloadBytes", count * block));
            }
            Reference.reachabilityFence(held);
        } catch (OutOfMemoryError expected) {
            failure = expected;
        } finally {
            // No method calls here: first-use linkage of Arrays.fill itself may need heap space.
            for (int i = 0; i < held.length; i++) held[i] = null;
        }
        System.gc();
        if (failure == null) {
            sample(t, "oom-cap", "达到分配上限，未观测到 OOM", 7, Map.of("blocks", count));
            return;
        }
        t.event("oom-caught", "JVM", "已捕获 OutOfMemoryError，释放保留数组后才输出这条事件", 8,
                Map.of("error", "OutOfMemoryError", "detail", String.valueOf(failure.getMessage()),
                        "blocks", count, "payloadBeforeError", count * block));
        sample(t, "oom-recovered", "检查子 JVM 释放数组后的内存，生产环境不应依赖捕获 OOM 来恢复业务", 10,
                Map.of("blocks", 0));
    }

    private static int hot(int x) {
        return (x * 31 + 7) ^ (x >>> 3);
    }

    private static void warmUp(Trace t) throws InterruptedException {
        var compiler = ManagementFactory.getCompilationMXBean();
        int result = 1;
        for (int round = 0; round <= 8; round++) {
            if (round > 0) for (int i = 0; i < 50_000; i++) result = hot(result + i);
            checksum = result;
            long timeMs = compiler != null && compiler.isCompilationTimeMonitoringSupported()
                    ? compiler.getTotalCompilationTime() : -1;
            String name = compiler == null ? "未报告" : compiler.getName();
            t.event("jit-warmup", "CompilationMXBean",
                    round == 0 ? "记录编译器信息与 JVM 启动以来的累计编译时间" :
                            "已调用 hot " + (round * 50_000) + " 次，累计编译时间包含其他方法",
                    round == 0 ? 5 : 8,
                    Map.of("calls", round * 50_000, "compiler", name, "totalCompilationMs", timeMs, "checksum", checksum),
                    Trace.states(Thread.currentThread()), Map.of("type", "jit", "round", round));
            Thread.sleep(45);
        }
    }

    private static void record(Trace t, boolean jit) throws Exception {
        if (!FlightRecorder.isAvailable()) throw new IllegalStateException("当前子 JVM 未提供 JFR");
        try (var recording = new Recording()) {
            recording.setMaxSize(8L * MiB);
            for (String name : jit ? List.of("jdk.Compilation") : GC_EVENTS)
                recording.enable(name).withThreshold(Duration.ZERO).withoutStackTrace();
            recording.start();
            if (jit) warmUp(t);
            else allocation(t, true);
            recording.stop();
            var file = Files.createTempFile("javalab-", ".jfr");
            try {
                recording.dump(file);
                readRecording(file, jit, t);
            } finally {
                Files.deleteIfExists(file);
            }
        }
    }

    private static void readRecording(java.nio.file.Path file, boolean jit, Trace t) throws IOException {
        var priority = new ArrayList<JfrRow>();
        var others = new ArrayList<JfrRow>();
        Comparator<JfrRow> byStart = Comparator.comparing(row -> Instant.parse(row.start()));
        var recentGc = new PriorityQueue<>(byStart);
        int seen = 0, target = 0, succeeded = 0, unknown = 0;
        try (var events = new RecordingFile(file)) {
            while (events.hasMoreEvents()) {
                RecordedEvent event = events.readEvent();
                String name = event.getEventType().getName();
                if (jit ? !name.equals("jdk.Compilation") : !GC_EVENTS.contains(name)) continue;
                seen++;
                String detail;
                boolean relevant = false;
                if (jit) {
                    RecordedMethod method = event.getValue("method");
                    String owner = method == null ? "?" : method.getType().getName();
                    String member = method == null ? "?" : method.getName();
                    relevant = owner.equals(JvmDiagnostics.class.getName()) && member.equals("hot");
                    // JDK 21+35 calls this field "succeded" in HotSpot's JFR metadata.xml.
                    Boolean success = null;
                    if (event.hasField("succeded")) success = event.getBoolean("succeded");
                    else if (event.hasField("succeeded")) success = event.getBoolean("succeeded");
                    if (relevant) {
                        target++;
                        if (success == null) unknown++;
                        else if (success) succeeded++;
                    }
                    detail = JvmCompiler.shortText(owner + "." + member, 88)
                            + " · " + (success == null ? "结果未提供" : success ? "编译成功" : "编译失败")
                            + " · " + event.getString("compiler")
                            + " · level " + event.getShort("compileLevel") + " · " + event.getLong("codeSize") + " B";
                } else {
                    detail = gcDetail(event);
                }
                var row = new JfrRow(name, event.getStartTime().toString(),
                        event.getDuration().toNanos() / 1_000_000d, JvmCompiler.shortText(detail, 180));
                if (jit) {
                    var items = relevant ? priority : others;
                    if (items.size() < MAX_JFR_ROWS) items.add(row);
                } else {
                    // RecordingFile iteration order is not chronological. Keep the end of the
                    // experiment in view, including its final explicit GC request when observed.
                    recentGc.offer(row);
                    if (recentGc.size() > MAX_JFR_ROWS) recentGc.poll();
                }
            }
        }
        if (jit) priority.addAll(others.subList(0, Math.min(others.size(), MAX_JFR_ROWS - priority.size())));
        else priority.addAll(recentGc);
        priority.sort(byStart);
        String message = "JFR 匹配 " + seen + " 条，展示 " + priority.size() + " 条" +
                (jit ? "，其中 hot 的编译尝试共 " + target + " 次" : "，按实际开始时间排序");
        Map<String, Object> vars = new LinkedHashMap<>();
        vars.put("recorded", seen);
        vars.put("displayed", priority.size());
        vars.put("selection", jit ? "hot-first" : "latest");
        if (jit) {
            vars.put("hotCompilations", target);
            if (unknown == 0) vars.put("hotSucceeded", succeeded);
        }
        t.event("jfr", "JFR", message, 0, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "jfr", "events", priority));
    }

    private static String gcDetail(RecordedEvent event) {
        String id = "GC #" + event.getInt("gcId") + " · ";
        return id + switch (event.getEventType().getName()) {
            case "jdk.GarbageCollection" -> event.getString("name") + " · " + event.getString("cause");
            case "jdk.G1GarbageCollection" -> event.getString("type");
            case "jdk.GCHeapSummary" -> event.getString("when") + " · 堆 " + event.getLong("heapUsed") / KiB + " KiB";
            case "jdk.G1HeapSummary" -> event.getString("when") + " · Eden " + event.getLong("edenUsedSize") / KiB
                    + " KiB · Survivor " + event.getLong("survivorUsedSize") / KiB + " KiB · "
                    + event.getInt("numberOfRegions") + " 个区";
            default -> event.getString("name");
        };
    }
}
