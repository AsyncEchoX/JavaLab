package lab.worker;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;

final class ConcurrencyProgress {
    private ConcurrencyProgress() {}

    static void deadlock(ConcurrencyScope s) throws Exception {
        var bean = ManagementFactory.getThreadMXBean();
        if (!bean.isSynchronizerUsageSupported()) {
            throw new UnsupportedOperationException("当前 JVM 不支持诊断可拥有同步器");
        }
        var left = new ReentrantLock();
        var right = new ReentrantLock();
        var bothHeld = new CountDownLatch(2);
        Thread a = lockPair(s, "A", left, right, "左", "右", bothHeld);
        Thread b = lockPair(s, "B", right, left, "右", "左", bothHeld);
        s.event("init", "两个平台线程以相反顺序申请两把可中断锁", 5, Map.of("cycle", false));
        a.start();
        b.start();
        s.await(bothHeld);
        s.until(() -> left.hasQueuedThread(b) && right.hasQueuedThread(a), "双向锁等待");
        s.until(() -> {
            long[] ids = bean.findDeadlockedThreads();
            return ids != null && Arrays.stream(ids).anyMatch(id -> id == a.threadId())
                    && Arrays.stream(ids).anyMatch(id -> id == b.threadId());
        }, "ThreadMXBean 检测到等待环");
        ThreadInfo ia = bean.getThreadInfo(a.threadId());
        ThreadInfo ib = bean.getThreadInfo(b.threadId());
        boolean cycle = ia.getLockOwnerId() == b.threadId() && ib.getLockOwnerId() == a.threadId();
        if (!cycle) throw new IllegalStateException("锁拥有者快照发生变化");
        s.event("cycle", "ThreadMXBean 已确认两条相反的等待边。可中断锁通常呈 WAITING", 19,
                Map.of("cycle", true, "A 等待", ia.getLockOwnerName(), "B 等待", ib.getLockOwnerName(),
                        "A 状态", ia.getThreadState().name(), "B 状态", ib.getThreadState().name()));
        a.interrupt();
        s.join(a, b);
        s.event("recovered", "中断 A 的第二次获取，finally 释放第一把锁，B 得以继续", 21,
                Map.of("cycle", false, "leftLocked", left.isLocked(), "rightLocked", right.isLocked()));
    }

    private static Thread lockPair(ConcurrencyScope s, String name, ReentrantLock first, ReentrantLock second,
                                   String one, String two, CountDownLatch bothHeld) {
        return s.actor(name, () -> {
            first.lockInterruptibly();
            try {
                s.event("hold", "取得" + one + "锁，接下来申请" + two + "锁", 9, Map.of("holding", one, "next", two));
                bothHeld.countDown();
                s.await(bothHeld);
                try {
                    second.lockInterruptibly();
                    try {
                        s.event("both", "两把锁都已获得，可以结束任务", 12, Map.of("holding", "左、右"));
                    } finally {
                        second.unlock();
                    }
                } catch (InterruptedException expected) {
                    s.event("interrupt", "申请第二把锁时收到中断，准备释放已有锁", 13, Map.of("holding", one, "interrupted", true));
                    Thread.currentThread().interrupt();
                }
            } finally {
                first.unlock();
            }
        });
    }

    /** Two real actors follow the same bounded yield protocol. Each barrier action samples a whole round. */
    static void livelock(ConcurrencyScope s) throws Exception {
        int[] lanes = {0, 0};
        var rounds = new AtomicInteger();
        var separated = new AtomicBoolean();
        var step = new CyclicBarrier(2, () -> {
            int turn = rounds.incrementAndGet();
            boolean pass = lanes[0] != lanes[1];
            separated.set(pass);
            s.event(pass ? "progress" : "yield", pass ? "第六轮由 B 留在原处，双方终于错开" :
                            "双方同时让路，又选择了同一侧。动作发生，通行没有进展", 8,
                    Map.of("round", turn, "A", lanes[0], "B", lanes[1], "progress", pass));
        });
        Thread a = pedestrian(s, "A", 0, lanes, step, separated);
        Thread b = pedestrian(s, "B", 1, lanes, step, separated);
        s.event("init", "通过屏障安排对称调度，前五轮双方都改变位置", 4, Map.of("A", 0, "B", 0, "progress", false));
        a.start();
        b.start();
        s.join(a, b);
        s.event("done", "有限步让路协议已结束，打破对称使双方通过", 19,
                Map.of("round", rounds.get(), "progress", separated.get()));
    }

    private static Thread pedestrian(ConcurrencyScope s, String name, int index, int[] lanes,
                                     CyclicBarrier step, AtomicBoolean separated) {
        return s.actor(name, () -> {
            for (int round = 1; round <= 6 && !separated.get(); ++round) {
                if (round < 6 || index == 0) lanes[index] = 1 - lanes[index];
                step.await(2, SECONDS);
            }
        });
    }

    static void starvation(ConcurrencyScope s) throws Exception {
        var lock = new ReentrantLock();
        var attempts = new CountDownLatch(1);
        Thread waiter = s.actor("短任务", () -> {
            int failures = 0;
            for (int i = 1; i <= 5; ++i) {
                if (lock.tryLock(25, MILLISECONDS)) {
                    lock.unlock();
                } else {
                    failures++;
                    s.event("timeout", "第 " + i + " 次限时申请失败，短任务还没有进入临界区", 9,
                            Map.of("attempts", i, "timeouts", failures));
                }
            }
            attempts.countDown();
            lock.lockInterruptibly();
            try {
                s.event("acquire", "资源释放后短任务终于获得锁", 13, Map.of("timeouts", failures, "acquired", true));
            } finally {
                lock.unlock();
            }
        });
        lock.lock();
        try {
            s.event("hold", "主线程持续占有资源，安排五次限时申请", 16, Map.of("held", true, "timeouts", 0));
            waiter.start();
            s.await(attempts);
            s.until(() -> lock.hasQueuedThread(waiter), "短任务排队");
            s.event("release", "五次尝试结束，主线程即将退出临界区", 18, Map.of("queued", lock.getQueueLength()));
        } finally {
            lock.unlock();
        }
        s.join(waiter);
        s.event("done", "展示有限时间内的资源饥饿，不能从这五次失败推断永久饥饿", 20, Map.of("held", lock.isLocked()));
    }

    static void channel(ConcurrencyScope s) throws Exception {
        var queue = new ArrayBlockingQueue<Integer>(2);
        var filled = new CountDownLatch(1);
        var received = new ArrayList<Integer>();
        Thread producer = s.actor("生产者", () -> {
            for (int i = 1; i <= 3; i++) {
                if (i == 3) filled.countDown();
                queue.put(i);
                channelSample(s, queue, "put", "放入元素 " + i, 8, i);
            }
        });
        Thread consumer = s.actor("消费者", () -> {
            for (int i = 1; i <= 3; i++) {
                int item = queue.take();
                received.add(item);
                channelSample(s, queue, "take", "取出元素 " + item, 13, item);
            }
        });
        s.event("init", "容量为 2，消费者暂未启动", 4, Map.of("capacity", 2, "size", queue.size()));
        producer.start();
        s.await(filled);
        s.state(producer, Thread.State.WAITING);
        s.observe(producer, "full", "队列已满，第三次 put 正在等待空间", 16,
                Map.of("capacity", 2, "size", queue.size(), "queue", queue.toString()), Map.of("queue", List.copyOf(queue)));
        consumer.start();
        s.join(producer, consumer);
        s.event("done", "生产与消费均完成。并发记录的先后可能不同于队列操作的生效顺序", 19,
                Map.of("capacity", 2, "size", queue.size(), "received", received.toString()));
    }

    private static void channelSample(ConcurrencyScope s, ArrayBlockingQueue<Integer> queue, String kind,
                                      String message, int line, int item) {
        List<Integer> snapshot = List.copyOf(queue);
        s.observe(Thread.currentThread(), kind, message, line, Map.of("item", item, "size", snapshot.size(),
                "capacity", 2, "queue", snapshot.toString()), Map.of("queue", snapshot));
    }
}
