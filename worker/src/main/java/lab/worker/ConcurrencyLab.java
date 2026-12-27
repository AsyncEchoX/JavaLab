package lab.worker;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/** Fixed, bounded experiments. Scheduling gates make key interleavings observable without faking states. */
public final class ConcurrencyLab {
    private ConcurrencyLab() {}

    public static void run(String id, Map<String, Object> options, Trace trace) throws Exception {
        if (!options.isEmpty()) throw new IllegalArgumentException("该实验仅使用内置参数");
        try (var scope = new ConcurrencyScope(trace)) {
            switch (id) {
                case "thread-create" -> creation(scope);
                case "thread-state" -> states(scope);
                case "synchronized" -> monitor(scope);
                case "reentrant-lock" -> reentrant(scope);
                case "fair-lock" -> fairness(scope);
                case "cas" -> ConcurrencyMemory.cas(scope);
                case "aba" -> ConcurrencyMemory.aba(scope);
                case "atomic-integer" -> ConcurrencyMemory.atomic(scope);
                case "volatile" -> ConcurrencyMemory.visibility(scope);
                case "happens-before" -> ConcurrencyMemory.handoff(scope);
                case "reordering" -> ConcurrencyMemory.storeBuffering(scope);
                case "aqs" -> ConcurrencyAqs.experiment(scope);
                case "condition" -> ConcurrencyTools.condition(scope);
                case "lock-support" -> ConcurrencyTools.parking(scope);
                case "count-down-latch" -> ConcurrencyTools.latch(scope);
                case "cyclic-barrier" -> ConcurrencyTools.barrier(scope);
                case "semaphore" -> ConcurrencyTools.semaphore(scope);
                case "thread-local" -> ConcurrencyTools.threadLocal(scope);
                case "completable-future" -> ConcurrencyTools.futures(scope);
                case "deadlock" -> ConcurrencyProgress.deadlock(scope);
                case "livelock" -> ConcurrencyProgress.livelock(scope);
                case "starvation" -> ConcurrencyProgress.starvation(scope);
                case "producer-consumer" -> ConcurrencyProgress.channel(scope);
                case "virtual-thread" -> virtual(scope);
                default -> throw new IllegalArgumentException("未知并发实验");
            }
            scope.check();
        }
    }

    private static void creation(ConcurrencyScope s) throws Exception {
        int[] value = {0};
        Thread t = s.actor("计算线程", () -> {
            s.event("run", "start 使 JVM 在新线程中调用 run", 6,
                    Map.of("result", value[0], "isAlive", Thread.currentThread().isAlive()));
            value[0] = 6 * 7;
            s.event("write", "计算线程写入共享数组", 7, Map.of("result", value[0], "isAlive", true));
        });
        s.event("new", "构造 Thread 尚未调度执行", 5, Map.of("result", value[0], "isAlive", t.isAlive()));
        s.event("start", "即将调用 start，此刻线程仍为 NEW", 9, Map.of("result", value[0], "isAlive", t.isAlive()));
        t.start();
        s.join(t);
        s.event("join", "join 正常返回，可以读到计算结果", 10, Map.of("result", value[0], "isAlive", t.isAlive()));
        try {
            t.start();
            throw new AssertionError("已终止的线程不能重新启动");
        } catch (IllegalThreadStateException expected) {
            s.event("restart-denied", "再次 start 被 JVM 拒绝，需要创建新的线程对象", 12,
                    Map.of("result", value[0], "isAlive", t.isAlive(), "exception", expected.getClass().getSimpleName()));
        }
    }

    private static void states(ConcurrencyScope s) throws Exception {
        Object gate = new Object();
        CountDownLatch atGate = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch timed = new CountDownLatch(1);
        List<String> history = new ArrayList<>();
        Thread actor = s.actor("观察对象", () -> {
            status(s, Thread.currentThread(), history, "进入 run，Java 的 RUNNABLE 同时涵盖就绪与运行", 8);
            atGate.countDown();
            synchronized (gate) {
                release.await();
            }
            timed.await(2, TimeUnit.SECONDS);
        });
        status(s, actor, history, "尚未调用 start", 7);
        synchronized (gate) {
            actor.start();
            // A transient BLOCKED inside the trace sink is not monitor contention on gate.
            s.await(atGate);
            s.state(actor, Thread.State.BLOCKED);
            status(s, actor, history, "主线程持有 gate，观察对象在等待进入 synchronized", 9);
        }
        s.state(actor, Thread.State.WAITING);
        status(s, actor, history, "拿到监视器后，观察对象在无时限的 await 中等待信号", 10);
        release.countDown();
        s.state(actor, Thread.State.TIMED_WAITING);
        status(s, actor, history, "第二次 await 指定了等待上限，可以由信号提前唤醒", 12);
        timed.countDown();
        s.join(actor);
        status(s, actor, history, "run 已返回，join 确认线程终止", 21);
    }

    private static void status(ConcurrencyScope s, Thread actor, List<String> history, String message, int line) {
        synchronized (history) {
            String state = actor.getState().name();
            history.add(state);
            s.observe(actor, "state", message, line, Map.of("state", state, "alive", actor.isAlive()),
                    Map.of("state", state, "history", List.copyOf(history)));
        }
    }

    private static void monitor(ConcurrencyScope s) throws Exception {
        Object gate = new Object();
        int[] value = {0};
        Thread contender = s.actor("竞争者", () -> {
            synchronized (gate) {
                value[0]++;
                s.event("acquire", "竞争者拿到同一个监视器并递增", 8, Map.of("count", value[0], "holdsLock", Thread.holdsLock(gate)));
            }
        });
        synchronized (gate) {
            s.event("enter", "主线程进入同步块", 11, Map.of("count", value[0], "holdsLock", Thread.holdsLock(gate)));
            synchronized (gate) {
                value[0]++;
                s.event("reenter", "同一线程再次进入，对计数器加一", 13, Map.of("count", value[0], "holdsLock", Thread.holdsLock(gate)));
            }
            contender.start();
            s.state(contender, Thread.State.BLOCKED);
            s.event("blocked", "内层已退出，外层仍持有监视器，竞争者处于 BLOCKED", 16,
                    Map.of("count", value[0], "holdsLock", Thread.holdsLock(gate)));
        }
        s.join(contender);
        s.event("exit", "两个临界区串行完成", 18, Map.of("count", value[0], "holdsLock", Thread.holdsLock(gate)));
    }

    private static void reentrant(ConcurrencyScope s) throws Exception {
        ReentrantLock lock = new ReentrantLock();
        Thread contender = s.actor("竞争者", () -> {
            boolean immediate = lock.tryLock();
            if (immediate) lock.unlock();
            s.event("try", "竞争者尝试立即获取，返回 " + immediate, 7, Map.of("tryLock", immediate, "holdCount", lock.getHoldCount()));
            lock.lockInterruptibly();
            try {
                s.event("acquire", "持有次数归零后，竞争者取得锁", 9,
                        Map.of("holdCount", lock.getHoldCount(), "queued", lock.getQueueLength()));
            } finally {
                lock.unlock();
            }
        });
        lock.lock();
        try {
            s.event("acquire", "主线程第一次加锁", 12, Map.of("holdCount", lock.getHoldCount()));
            lock.lock();
            try {
                s.event("reenter", "再次加锁，只增加本线程持有次数", 14, Map.of("holdCount", lock.getHoldCount()));
                contender.start();
                s.until(() -> lock.hasQueuedThread(contender), "竞争者入队");
                s.state(contender, Thread.State.WAITING);
                s.event("queued", "竞争者进入同步队列并等待", 15,
                        Map.of("holdCount", lock.getHoldCount(), "queued", lock.getQueueLength()));
            } finally {
                lock.unlock();
            }
            s.event("partial-release", "释放一次后仍持有锁", 17,
                    Map.of("holdCount", lock.getHoldCount(), "queued", lock.getQueueLength()));
        } finally {
            lock.unlock();
        }
        s.join(contender);
        s.event("unlocked", "所有加锁操作都已配对释放", 19, Map.of("locked", lock.isLocked(), "holdCount", lock.getHoldCount()));
    }

    private static void fairness(ConcurrencyScope s) throws Exception {
        for (boolean fair : new boolean[]{true, false}) {
            ReentrantLock lock = new ReentrantLock(fair);
            String label = fair ? "公平" : "非公平";
            List<String> order = new ArrayList<>();
            lock.lock();
            Thread a = waitingActor(s, label + "-A", lock, order);
            Thread b = waitingActor(s, label + "-B", lock, order);
            try {
                a.start();
                s.until(() -> lock.hasQueuedThread(a), "A 进入同步队列");
                s.event("queue", label + "锁，先让 A 排队", 11, Map.of("fair", fair, "queued", lock.getQueueLength()));
                b.start();
                s.until(() -> lock.hasQueuedThread(b), "B 进入同步队列");
                s.event("queue", label + "锁，再让 B 排队", 12, Map.of("fair", fair, "queued", lock.getQueueLength()));
            } finally {
                lock.unlock();
            }
            boolean acquired = lock.tryLock(0, TimeUnit.NANOSECONDS);
            if (acquired) {
                try {
                    order.add("主线程");
                    s.event("late-acquire", "主线程在解锁后用零时限 tryLock 再次拿到锁", 14,
                            Map.of("fair", fair, "order", String.join(" → ", order)));
                } finally {
                    lock.unlock();
                }
            }
            s.join(a, b);
            s.event("order", label + "锁本轮顺序。非公平锁允许插队，具体结果由调度决定", 17,
                    Map.of("fair", fair, "order", String.join(" → ", order), "lateAcquired", acquired));
        }
    }

    private static Thread waitingActor(ConcurrencyScope s, String name, ReentrantLock lock, List<String> order) {
        return s.actor(name, () -> {
            lock.lockInterruptibly();
            try {
                order.add(name);
                s.event("acquire", "已排队的线程获得锁", 9,
                        Map.of("fair", lock.isFair(), "order", String.join(" → ", order)));
            } finally {
                lock.unlock();
            }
        });
    }

    private static void virtual(ConcurrencyScope s) throws Exception {
        var ready = new CountDownLatch(4);
        var release = new CountDownLatch(1);
        List<Thread> threads = new ArrayList<>();
        for (int i = 1; i <= 4; ++i) {
            threads.add(s.virtual("虚拟-" + i, () -> {
                Thread current = Thread.currentThread();
                s.event("virtual-start", "虚拟线程开始执行，通过 isVirtual 核验", 8,
                        Map.of("virtual", current.isVirtual(), "id", current.threadId()));
                ready.countDown();
                release.await();
                s.event("virtual-resume", "闸门已打开，虚拟线程继续运行", 11,
                        Map.of("virtual", current.isVirtual(), "id", current.threadId()));
            }));
        }
        s.event("created", "创建四个虚拟线程，暂不启动", 7, Map.of("created", threads.size()));
        threads.forEach(Thread::start);
        s.await(ready);
        for (Thread thread : threads) s.state(thread, Thread.State.WAITING);
        s.event("parked", "四个虚拟线程都在等待。这里没有采集载体线程映射", 15,
                Map.of("waiting", threads.stream().filter(t -> t.getState() == Thread.State.WAITING).count()));
        release.countDown();
        s.join(threads.toArray(Thread[]::new));
        s.event("joined", "四个任务均已退出", 17, Map.of("alive", threads.stream().filter(Thread::isAlive).count()));
    }
}
