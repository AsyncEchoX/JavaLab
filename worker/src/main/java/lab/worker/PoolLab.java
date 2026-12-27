package lab.worker;

import java.util.AbstractQueue;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.RejectedExecutionHandler;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.NANOSECONDS;

/**
 * Runs only in the experiment process. The real executor owns scheduling, work transfer and rejection.
 * Observers serialize short snapshots, never a blocking queue wait, task body, join or executor call.
 */
public final class PoolLab {
    private final PoolConfig config;
    private final Trace trace;
    private final Thread submitter = Thread.currentThread();
    private final CountDownLatch settled;
    private final BlockingQueue<Runnable> queue;
    private final ThreadPoolExecutor pool;
    private final RejectedExecutionHandler policy;
    private final List<Thread> created = new ArrayList<>();
    private final Map<Thread, Slot> workers = new LinkedHashMap<>();
    private final List<Integer> completed = new ArrayList<>();
    private final List<Integer> failed = new ArrayList<>();
    private final List<Integer> rejected = new ArrayList<>();
    private final List<Integer> dropped = new ArrayList<>();
    private final AtomicReference<Throwable> unexpected = new AtomicReference<>();
    private Integer callerTask;
    private int submitted;
    private int started;
    private long firstSubmit;
    private long lastSettlement;
    private long waitedNanos;

    public static void run(String id, Map<String, Object> options, Trace trace) throws Exception {
        if (!"pool".equals(id)) throw new IllegalArgumentException("未知线程池实验");
        new PoolLab(PoolConfig.parse(options), trace).experiment();
    }

    private PoolLab(PoolConfig config, Trace trace) {
        this.config = config;
        this.trace = trace;
        settled = new CountDownLatch(config.count());
        queue = config.queue();
        policy = config.rejectionHandler();
        pool = new ThreadPoolExecutor(config.core(), config.max(), config.keepAlive(), MILLISECONDS,
                new ObservedQueue(), this::newWorker, this::onReject);
        pool.allowCoreThreadTimeOut(config.coreTimeout());
    }

    private void experiment() throws Exception {
        long deadline = System.nanoTime() + MILLISECONDS.toNanos(12_000);
        try {
            emit("pool-open", null, "创建线程池，核心线程默认按需启动", 5);
            for (int i = 1; i <= config.count(); i++) {
                checkTime(deadline);
                submit(i);
                if (config.preset().equals("shutdown") && i == Math.ceilDiv(config.count(), 2)) {
                    requestShutdown();
                }
                if (i != config.count()) Thread.sleep(config.interval());
            }
            if (!settled.await(remaining(deadline), NANOSECONDS)) throw new TimeoutException("任务未在预算内结束");
            emit("drain", null, "所有提交都有结果，完成数含抛出异常和由提交者执行的任务", 23);
            if (!pool.isShutdown()) {
                // Keep the executor open to observe an actual idle timeout before shutdown.
                int target = config.coreTimeout() ? 0 : config.core();
                long until = Math.min(deadline, System.nanoTime() + MILLISECONDS.toNanos(config.keepAlive() + 300));
                // processWorkerExit removes a worker from the executor just before our wrapper returns.
                // Wait for the wrapper's final observation to avoid labelling an idle exit as shutdown.
                while (observedWorkerCount() > target && remaining(until) > 0) Thread.sleep(10);
                requestShutdown();
            }
            if (!pool.awaitTermination(remaining(deadline), NANOSECONDS)) throw new TimeoutException("线程池未能关闭");
            joinWorkers(deadline);
            if (unexpected.get() != null) throw new IllegalStateException("工作线程异常退出", unexpected.get());
            emit("terminated", null, "线程池已终止，工作线程均已退出。触发拒绝 " + rejected.size()
                    + " 次，其中实际丢弃 " + dropped.size() + " 个任务", 26);
        } finally {
            if (!pool.isTerminated()) {
                pool.shutdownNow();
                pool.awaitTermination(500, MILLISECONDS);
                joinWorkers(System.nanoTime() + MILLISECONDS.toNanos(400));
            }
        }
    }

    private synchronized int observedWorkerCount() {
        return workers.size();
    }

    private void requestShutdown() {
        pool.shutdown();
        emit("shutdown", null, "调用 shutdown，停止接收新任务，继续执行已接收的任务", shutdownLine());
    }

    private int shutdownLine() {
        return config.preset().equals("shutdown") ? 20 : 25;
    }

    private void joinWorkers(long deadline) throws InterruptedException, TimeoutException {
        List<Thread> copy;
        synchronized (this) {
            copy = List.copyOf(created);
        }
        for (Thread thread : copy) {
            NANOSECONDS.timedJoin(thread, remaining(deadline));
            if (thread.isAlive()) throw new TimeoutException("工作线程未及时退出");
        }
    }

    private void checkTime(long deadline) throws TimeoutException {
        if (remaining(deadline) == 0) throw new TimeoutException("超出线程池实验时间预算");
        if (unexpected.get() != null) throw new IllegalStateException("工作线程异常退出", unexpected.get());
    }

    private static long remaining(long deadline) {
        return Math.max(0L, deadline - System.nanoTime());
    }

    private void submit(int id) {
        synchronized (this) {
            submitted++;
            emit("submit", id, "提交任务 #" + id, 13);
        }
        Task task = new Task(id);
        if (id == 1) firstSubmit = task.submittedAt;
        try {
            pool.execute(task);
        } catch (RejectedExecutionException rejectedTask) {
            // AbortPolicy has thrown. The loop keeps submitting to measure later recovery.
            drop(id, "AbortPolicy 抛出拒绝异常，提交循环捕获它后继续");
        }
    }

    private synchronized Thread newWorker(Runnable worker) {
        String name = "W-" + (created.size() + 1);
        Thread thread = Thread.ofPlatform().name(name).daemon(true).unstarted(() -> {
            boolean abrupt = true;
            try {
                worker.run();
                abrupt = false;
            } finally {
                onRetire(abrupt);
            }
        });
        thread.setUncaughtExceptionHandler((ignored, error) -> {
            if (!(error instanceof DemoFailure)) unexpected.compareAndSet(null, error);
        });
        created.add(thread);
        workers.put(thread, new Slot());
        emit("create", null, "ThreadFactory 创建 " + name + "，此刻尚未 start", 7);
        return thread;
    }

    private synchronized void onRetire(boolean abrupt) {
        Thread current = Thread.currentThread();
        workers.remove(current);
        boolean closing = pool.isShutdown();
        String cause = abrupt ? "任务异常使这个工作线程退出" :
                closing ? "关闭期间工作线程退出" : "空闲超时，工作线程退出";
        emit("retire", null, current.getName() + " · " + cause, abrupt ? 16 : closing ? shutdownLine() : 8);
    }

    private void onReject(Runnable runnable, ThreadPoolExecutor executor) {
        Task task = (Task) runnable;
        int id = task.id;
        boolean closed = executor.isShutdown();
        synchronized (this) {
            rejected.add(id);
            emit("reject", id, (closed ? "线程池已关闭" : "线程池与队列无法接收任务") +
                    "，任务 #" + id + " 触发 " + config.policy(), 7);
        }
        if (!closed && policy instanceof ThreadPoolExecutor.CallerRunsPolicy) {
            emit("caller-runs", id, "提交者同步执行 #" + id + "，后续提交将推迟", 7);
        }
        // Invoke the selected JDK implementation. DiscardOldestPolicy calls the queue's no-arg poll.
        policy.rejectedExecution(runnable, executor);
        if (closed || policy instanceof ThreadPoolExecutor.DiscardPolicy) {
            drop(id, closed ? "关闭后该策略直接丢弃新任务" : "DiscardPolicy 静默丢弃新任务");
        }
    }

    private synchronized void drop(int id, String reason) {
        lastSettlement = System.nanoTime();
        dropped.add(id);
        emit("drop", id, "#" + id + " · " + reason, policy instanceof ThreadPoolExecutor.AbortPolicy ? 19 : 7);
        settled.countDown();
    }

    private synchronized void onStart(Task task) {
        long elapsed = System.nanoTime() - task.submittedAt;
        started++;
        waitedNanos += elapsed;
        Slot slot = workers.get(Thread.currentThread());
        boolean reused = false;
        if (slot == null) {
            callerTask = task.id;
        } else {
            slot.task = task.id;
            reused = slot.uses++ > 0;
        }
        emit(reused ? "reuse" : "start", task.id, (reused ? "复用工作线程执行 #" : "开始执行 #")
                + task.id + "，提交至启动 " + round(elapsed / 1e6) + " ms", 14);
    }

    private synchronized void onFinish(int id, boolean failure, boolean interrupted) {
        lastSettlement = System.nanoTime();
        Slot slot = workers.get(Thread.currentThread());
        if (slot == null) callerTask = null;
        else slot.task = null;
        if (interrupted) {
            drop(id, "实验提前结束，任务收到中断");
            return;
        }
        completed.add(id);
        if (failure) failed.add(id);
        emit(failure ? "fail" : "complete", id, "任务 #" + id +
                (failure ? " 抛出实验异常，沿 execute 路径传播" : " 已完成"), failure ? 16 : 17);
        settled.countDown();
    }

    /** The worker slots show real thread creation and wrapper lifetimes. A replacement may overlap a dying wrapper. */
    private synchronized void emit(String kind, Integer id, String message, int line) {
        var vars = new LinkedHashMap<String, Object>();
        var states = new LinkedHashMap<String, String>();
        states.put(submitter.getName(), submitter.getState().name());
        List<Map<String, Object>> slots = new ArrayList<>();
        int active = 0;
        for (var entry : workers.entrySet()) {
            Thread thread = entry.getKey();
            Slot slot = entry.getValue();
            if (slot.task != null) active++;
            var worker = new LinkedHashMap<String, Object>();
            worker.put("name", thread.getName());
            worker.put("task", slot.task);
            worker.put("uses", slot.uses);
            worker.put("state", thread.getState().name());
            states.put(thread.getName(), (String) worker.get("state"));
            slots.add(worker);
        }
        Thread actor = Thread.currentThread();
        states.putIfAbsent(actor.getName(), actor.getState().name());
        // Snapshot the actual queue. An offer can already have been consumed by a concurrent take.
        List<Integer> queued = new ArrayList<>();
        for (Object runnable : queue.toArray()) queued.add(((Task) runnable).id);
        vars.put("active", active);
        vars.put("core", config.core());
        vars.put("max", config.max());
        vars.put("poolSize", slots.size());
        vars.put("queued", queued.size());
        vars.put("submitted", submitted);
        vars.put("completed", completed.size());
        vars.put("rejected", rejected.size());
        vars.put("failed", failed.size());
        vars.put("dropped", dropped.size());
        vars.put("avgWaitMs", started > 0 ? round(waitedNanos / 1e6 / started) : 0.0);
        long end = completed.size() + dropped.size() == config.count() ? lastSettlement : System.nanoTime();
        vars.put("throughput", completed.isEmpty() || end <= firstSubmit ? 0.0 : round(completed.size() * 1e9 / (end - firstSubmit)));
        vars.put("queueCapacity", config.capacity());
        vars.put("queueType", config.queueType());
        vars.put("rejectionPolicy", config.policy());
        vars.put("keepAliveTime", config.keepAlive());
        vars.put("allowCoreThreadTimeOut", config.coreTimeout());
        vars.put("submitInterval", config.interval());
        vars.put("taskDuration", config.duration());
        vars.put("taskCount", config.count());

        var view = new LinkedHashMap<String, Object>();
        view.put("preset", config.preset());
        view.put("queue", queued);
        view.put("workers", slots);
        view.put("task", id);
        view.put("callerTask", callerTask);
        view.put("completed", List.copyOf(completed));
        view.put("failed", List.copyOf(failed));
        view.put("rejected", List.copyOf(rejected));
        view.put("dropped", List.copyOf(dropped));
        view.put("shutdown", pool.isShutdown());
        trace.event(kind, Thread.currentThread().getName(), message, line, vars, states, view);
    }

    private static double round(double n) {
        return Math.round(n * 100.0) / 100.0;
    }

    private static final class Slot {
        Integer task;
        int uses;
    }

    private static final class DemoFailure extends RuntimeException {}

    private final class Task implements Runnable {
        final int id;
        final long submittedAt = System.nanoTime();

        Task(int id) {
            this.id = id;
        }

        @Override public void run() {
            onStart(this);
            boolean interrupted = false;
            boolean failure = config.preset().equals("exception") && id == 1;
            try {
                Thread.sleep(config.duration());
                if (failure) throw new DemoFailure();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                interrupted = true;
            } finally {
                onFinish(id, failure, interrupted);
            }
        }
    }

    /** Decorator over a real JDK queue. Blocking operations are never performed under the trace monitor. */
    private final class ObservedQueue extends AbstractQueue<Runnable> implements BlockingQueue<Runnable> {
        @Override public boolean offer(Runnable value) {
            synchronized (PoolLab.this) {
                if (!queue.offer(value)) return false;
                int id = ((Task) value).id;
                emit("enqueue", id, "任务 #" + id + (config.capacity() == 0
                        ? " 直接移交给等待者，不占用队列空间" : " 成功加入工作队列"), 4);
                return true;
            }
        }

        private Runnable received(Runnable value) {
            if (value != null) {
                int id = ((Task) value).id;
                emit("dequeue", id, "工作线程" + (config.capacity() == 0 ? "接手 #" : "取出 #") + id, 4);
            }
            return value;
        }

        @Override public Runnable take() throws InterruptedException { return received(queue.take()); }
        @Override public Runnable poll(long timeout, TimeUnit unit) throws InterruptedException {
            return received(queue.poll(timeout, unit));
        }

        @Override public Runnable poll() {
            Runnable value = queue.poll();
            if (value != null) drop(((Task) value).id, "DiscardOldestPolicy 移除队首，再重试刚提交的任务");
            return value;
        }

        @Override public int size() { return queue.size(); }
        @Override public Iterator<Runnable> iterator() { return queue.iterator(); }
        @Override public Runnable peek() { return queue.peek(); }
        @Override public int remainingCapacity() { return queue.remainingCapacity(); }
        @Override public void put(Runnable r) throws InterruptedException { queue.put(r); }
        @Override public boolean offer(Runnable r, long time, TimeUnit unit) throws InterruptedException {
            return queue.offer(r, time, unit);
        }
        @Override public int drainTo(Collection<? super Runnable> c) { return queue.drainTo(c); }
        @Override public int drainTo(Collection<? super Runnable> c, int n) { return queue.drainTo(c, n); }
    }
}
