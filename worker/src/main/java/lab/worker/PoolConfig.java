package lab.worker;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionHandler;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;

/** Bounds apply independently of the controls supplied by the desktop. Durations are milliseconds. */
record PoolConfig(String preset, int core, int max, int keepAlive, boolean coreTimeout,
                  String queueType, int capacity, int interval, int duration, int count, String policy) {
    private static final Set<String> KEYS = Set.of(
            "preset", "corePoolSize", "maximumPoolSize", "keepAliveTime",
            "allowCoreThreadTimeOut", "queueType", "queueCapacity", "submitInterval",
            "taskDuration", "taskCount", "rejectionPolicy");
    private static final Map<String, Map<String, Object>> PRESETS = Map.of(
            "burst", Map.of(),
            "slow", Map.of("corePoolSize", 1, "maximumPoolSize", 2, "queueType", "LinkedBlockingQueue",
                    "taskDuration", 850, "taskCount", 8, "submitInterval", 140),
            "saturation", Map.of("corePoolSize", 1, "maximumPoolSize", 2, "queueCapacity", 2,
                    "taskDuration", 580, "taskCount", 10, "submitInterval", 20,
                    "rejectionPolicy", "CallerRunsPolicy"),
            "exception", Map.of("taskCount", 8, "submitInterval", 95, "taskDuration", 350),
            "shutdown", Map.of("taskCount", 10, "submitInterval", 85, "taskDuration", 500));

    static PoolConfig parse(Map<String, Object> options) {
        if (!KEYS.containsAll(options.keySet())) {
            throw new IllegalArgumentException("存在未知的线程池参数");
        }
        String preset = choice(options, "preset", "burst", PRESETS.keySet());
        Map<String, Object> args = new HashMap<>(PRESETS.get(preset));
        args.putAll(options);
        int core = integer(args, "corePoolSize", 2, 0, 4);
        int max = integer(args, "maximumPoolSize", 4, 1, 4);
        int keepAlive = integer(args, "keepAliveTime", 480, 0, 1500);
        if (!(args.getOrDefault("allowCoreThreadTimeOut", false) instanceof Boolean timeout)) {
            throw new IllegalArgumentException("allowCoreThreadTimeOut 只能是布尔值");
        }
        String queue = choice(args, "queueType", "ArrayBlockingQueue",
                Set.of("ArrayBlockingQueue", "LinkedBlockingQueue", "SynchronousQueue"));
        int capacity = integer(args, "queueCapacity", 3, 1, 32);
        int interval = integer(args, "submitInterval", 45, 0, 500);
        int duration = integer(args, "taskDuration", 420, 20, 1000);
        int count = integer(args, "taskCount", 12, 1, 32);
        String policy = choice(args, "rejectionPolicy", "AbortPolicy",
                Set.of("AbortPolicy", "CallerRunsPolicy", "DiscardPolicy", "DiscardOldestPolicy"));
        if (core > max) throw new IllegalArgumentException("核心线程数不能超过最大线程数");
        if (timeout && keepAlive == 0) throw new IllegalArgumentException("允许核心线程超时需要正的空闲时间");
        if (queue.equals("SynchronousQueue") && policy.equals("DiscardOldestPolicy")) {
            // The JDK handler retries execute recursively. A rendezvous queue has no head to evict.
            throw new IllegalArgumentException("直接移交队列没有队首可丢弃，不能配合 DiscardOldestPolicy");
        }
        int estimate = (count - 1) * interval + Math.ceilDiv(count, Math.max(1, core)) * duration + keepAlive;
        if (estimate > 9500) {
            throw new IllegalArgumentException("保守估算耗时 " + estimate + " ms 超过 9500 ms，请减少任务数或缩短间隔与耗时");
        }
        return new PoolConfig(preset, core, max, keepAlive, timeout, queue,
                queue.equals("SynchronousQueue") ? 0 : capacity, interval, duration, count, policy);
    }

    BlockingQueue<Runnable> queue() {
        return switch (queueType) {
            case "ArrayBlockingQueue" -> new ArrayBlockingQueue<>(capacity);
            case "LinkedBlockingQueue" -> new LinkedBlockingQueue<>(capacity);
            case "SynchronousQueue" -> new SynchronousQueue<>();
            default -> throw new IllegalArgumentException("未知工作队列");
        };
    }

    RejectedExecutionHandler rejectionHandler() {
        return switch (policy) {
            case "AbortPolicy" -> new ThreadPoolExecutor.AbortPolicy();
            case "CallerRunsPolicy" -> new ThreadPoolExecutor.CallerRunsPolicy();
            case "DiscardPolicy" -> new ThreadPoolExecutor.DiscardPolicy();
            case "DiscardOldestPolicy" -> new ThreadPoolExecutor.DiscardOldestPolicy();
            default -> throw new IllegalArgumentException("未知拒绝策略");
        };
    }

    private static int integer(Map<String, Object> args, String key, int fallback, int min, int max) {
        Object raw = args.getOrDefault(key, fallback);
        if (raw instanceof Number n && n.doubleValue() == n.intValue() && n.intValue() >= min && n.intValue() <= max) {
            return n.intValue();
        }
        throw new IllegalArgumentException(key + " 必须是 " + min + " 到 " + max + " 的整数");
    }

    private static String choice(Map<String, Object> args, String key, String fallback, Set<String> choices) {
        if (args.getOrDefault(key, fallback) instanceof String value && choices.contains(value)) return value;
        throw new IllegalArgumentException(key + " 不在可选范围内");
    }
}
