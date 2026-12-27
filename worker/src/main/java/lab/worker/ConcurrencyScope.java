package lab.worker;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;

import static java.util.concurrent.TimeUnit.NANOSECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;

/**
 * One scope per child experiment. Centralizes short observation timeouts, thread ownership and cleanup.
 * A failed actor is surfaced on the controlling thread instead of silently leaving another actor asleep.
 */
final class ConcurrencyScope implements AutoCloseable {
    @FunctionalInterface interface Action { void run() throws Exception; }

    private final Thread controller = Thread.currentThread();
    private final Trace trace;
    private final List<Thread> actors = new ArrayList<>();
    private final AtomicReference<Throwable> failure = new AtomicReference<>();
    private final long deadline = System.nanoTime() + SECONDS.toNanos(9);

    ConcurrencyScope(Trace trace) {
        this.trace = trace;
    }

    Thread actor(String name, Action body) {
        return add(Thread.ofPlatform().daemon().name(name), body);
    }

    Thread virtual(String name, Action body) {
        return add(Thread.ofVirtual().name(name), body);
    }

    private synchronized Thread add(Thread.Builder builder, Action body) {
        if (actors.size() >= 4) throw new IllegalStateException("单个实验最多创建 4 个工作线程");
        Thread thread = builder.unstarted(() -> {
            try {
                body.run();
            } catch (Throwable problem) {
                failure.compareAndSet(null, problem);
            }
        });
        actors.add(thread);
        return thread;
    }

    ExecutorService executor(int workers) {
        return Executors.newFixedThreadPool(workers, runnable -> {
            synchronized (this) {
                return actor("任务线程-" + (actors.size() + 1), runnable::run);
            }
        });
    }

    String name(Thread thread) {
        return thread == controller ? "主线程" : thread.getName();
    }

    void event(String kind, String message, int line, Map<String, ?> vars) {
        observe(Thread.currentThread(), kind, message, line, vars, null);
    }

    synchronized void observe(Thread actor, String kind, String message, int line, Map<String, ?> vars, Object view) {
        Map<String, String> states = new LinkedHashMap<>();
        states.put(name(controller), controller.getState().name());
        for (Thread thread : actors) states.put(name(thread), thread.getState().name());
        trace.event(kind, name(actor), message, line, vars, states, view);
    }

    void await(CountDownLatch latch) throws Exception {
        if (!latch.await(timeLeft(), NANOSECONDS)) throw new TimeoutException("等待实验信号超时");
        check();
    }

    void until(BooleanSupplier condition, String target) throws Exception {
        long end = System.nanoTime() + timeLeft();
        while (!condition.getAsBoolean()) {
            check();
            if (System.nanoTime() >= end) throw new TimeoutException("未在限定时间内观察到" + target);
            Thread.sleep(1);
        }
    }

    void state(Thread actor, Thread.State expected) throws Exception {
        until(() -> actor.getState() == expected, actor.getName() + " 的 " + expected + " 状态");
    }

    void join(Thread... threads) throws Exception {
        for (Thread thread : threads) {
            NANOSECONDS.timedJoin(thread, timeLeft());
            check();
            if (thread.isAlive()) throw new TimeoutException(thread.getName() + " 未按时退出");
        }
    }

    private long timeLeft() throws TimeoutException {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) throw new TimeoutException("并发实验超过内部时间预算");
        return Math.min(remaining, SECONDS.toNanos(3));
    }

    void check() {
        Throwable problem = failure.get();
        if (problem != null) throw new IllegalStateException("实验线程异常终止", problem);
    }

    @Override public void close() throws InterruptedException {
        List<Thread> copy;
        synchronized (this) {
            copy = List.copyOf(actors);
        }
        for (Thread actor : copy) if (actor.isAlive()) actor.interrupt();
        for (Thread actor : copy) {
            actor.join(250);
            if (actor.isAlive()) throw new IllegalStateException(actor.getName() + " 未能响应中断");
        }
    }
}
