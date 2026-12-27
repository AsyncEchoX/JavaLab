package lab.worker;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;

/**
 * 串行化事件的时间戳与序号。sink 在锁内同步写 JSON，调用方返回后才可复用快照对象。
 * atMs 是相对本次 worker 的单调时钟，包含采样开销，不能用于微基准。
 */
public final class Trace {
    public static final int EVENT_LIMIT = 1_500;
    private final long start = System.nanoTime();
    private final Consumer<Map<String, Object>> sink;
    private int sequence;

    public Trace(Consumer<Map<String, Object>> sink) {
        this.sink = Objects.requireNonNull(sink);
    }

    public double elapsedMs() {
        return (System.nanoTime() - start) / 1_000_000.0;
    }

    public synchronized int count() {
        return sequence;
    }

    public synchronized void event(String kind, String actor, String message, int line,
                                   Map<String, ?> vars, Map<String, String> threads, Object view) {
        if (sequence >= EVENT_LIMIT) throw new IllegalStateException("超过 1500 条实验事件，已停止记录");
        if (line < 0) throw new IllegalArgumentException("行号不能为负数");
        var row = new LinkedHashMap<String, Object>();
        row.put("seq", ++sequence);
        row.put("atMs", elapsedMs());
        row.put("kind", Objects.requireNonNull(kind));
        row.put("actor", Objects.requireNonNull(actor));
        row.put("message", Objects.requireNonNull(message));
        row.put("line", line);
        row.put("vars", Map.copyOf(vars));
        row.put("threads", Map.copyOf(threads));
        if (view != null) row.put("view", view);
        sink.accept(row);
    }

    public void event(String kind, String actor, String message, int line, Map<String, ?> vars) {
        event(kind, actor, message, line, vars, states(Thread.currentThread()), null);
    }

    public static Map<String, String> states(Thread... threads) {
        var states = new LinkedHashMap<String, String>();
        for (var thread : threads) {
            if (thread != null) states.put(thread.getName(), thread.getState().name());
        }
        return states;
    }
}
