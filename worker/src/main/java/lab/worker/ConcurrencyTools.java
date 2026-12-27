package lab.worker;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;
import java.util.concurrent.locks.ReentrantLock;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;

final class ConcurrencyTools {
    private ConcurrencyTools() {}

    static void condition(ConcurrencyScope s) throws Exception {
        var lock = new ReentrantLock();
        var changed = lock.newCondition();
        var preparing = new CountDownLatch(1);
        boolean[] ready = {false};
        Thread waiter = s.actor("等待者", () -> {
            lock.lockInterruptibly();
            try {
                s.event("check", "持锁检查条件。条件不成立，进入等待循环", 10,
                        Map.of("ready", ready[0], "held", lock.isHeldByCurrentThread()));
                preparing.countDown();
                while (!ready[0]) changed.await();
                s.event("resume", "await 返回时已经重新取得锁，再次检查条件", 12,
                        Map.of("ready", ready[0], "held", lock.isHeldByCurrentThread()));
            } finally {
                lock.unlock();
            }
        });
        waiter.start();
        s.await(preparing);
        lock.lockInterruptibly();
        try {
            s.state(waiter, Thread.State.WAITING);
            s.event("await", "等待者暂时释放锁，主线程可以修改状态", 16,
                    Map.of("ready", ready[0], "condition", lock.getWaitQueueLength(changed), "queued", lock.getQueueLength()));
            ready[0] = true;
            changed.signal();
            s.event("signal", "主线程发出通知，仍持有锁。等待者需要在同步队列中重新竞争", 18,
                    Map.of("ready", ready[0], "held", lock.isHeldByCurrentThread(),
                            "condition", lock.getWaitQueueLength(changed), "queued", lock.getQueueLength()));
        } finally {
            lock.unlock();
        }
        s.join(waiter);
        s.event("done", "条件成立，等待者正常退出", 20, Map.of("ready", ready[0], "locked", lock.isLocked()));
    }

    static void parking(ConcurrencyScope s) throws Exception {
        var pass = new AtomicBoolean();
        Object blocker = new Object();
        Thread worker = s.actor("停泊者", () -> {
            s.event("parking", "先检查条件，再进入 park", 8, Map.of("pass", pass.get()));
            long deadline = System.nanoTime() + SECONDS.toNanos(3);
            while (!pass.get() && !Thread.currentThread().isInterrupted() && System.nanoTime() < deadline) {
                LockSupport.park(blocker);
            }
            if (!pass.get()) throw new IllegalStateException("等待外部许可超时或被中断");
            s.event("resume", "park 返回后再次检查条件，确定可以继续", 9, Map.of("pass", pass.get()));

            // No logging between unpark and park. An incidental blocking call could consume the permit.
            Thread self = Thread.currentThread();
            LockSupport.unpark(self);
            LockSupport.unpark(self);
            long start = System.nanoTime();
            LockSupport.parkNanos(MILLISECONDS.toNanos(65));
            long one = System.nanoTime();
            LockSupport.parkNanos(MILLISECONDS.toNanos(65));
            long two = System.nanoTime();
            s.event("permits", "连续 unpark 两次，再计时两次限时 park。允许虚假唤醒，耗时仅作观察", 14,
                    Map.of("firstMicros", (one - start) / 1_000, "secondMicros", (two - one) / 1_000));
        });
        worker.start();
        s.until(() -> LockSupport.getBlocker(worker) == blocker && worker.getState() == Thread.State.WAITING,
                "指定 blocker 上的 park");
        s.event("parked", "通过 getBlocker 确认停泊对象，线程状态为 WAITING", 17,
                Map.of("pass", pass.get(), "matchesBlocker", LockSupport.getBlocker(worker) == blocker));
        pass.set(true);
        LockSupport.unpark(worker);
        s.join(worker);
        s.event("done", "唤醒依赖许可，业务条件由独立的共享状态表示", 20, Map.of("pass", pass.get()));
    }

    static void latch(ConcurrencyScope s) throws Exception {
        var latch = new CountDownLatch(2);
        var first = new CountDownLatch(1);
        int[] pieces = new int[2];
        Thread a = s.actor("片段-A", () -> {
            pieces[0] = 19;
            latch.countDown();
            s.event("countdown", "A 写入 19 并将计数减一", 8, Map.of("count", latch.getCount(), "a", pieces[0]));
            first.countDown();
        });
        Thread b = s.actor("片段-B", () -> {
            s.await(first);
            pieces[1] = 23;
            latch.countDown();
            s.event("countdown", "B 写入 23 并将计数减到零", 12, Map.of("count", latch.getCount(), "b", pieces[1]));
        });
        s.event("init", "两个一次性到达信号，主线程等待汇总", 4, Map.of("count", latch.getCount()));
        a.start();
        b.start();
        s.await(latch);
        int sum = pieces[0] + pieces[1];
        s.join(a, b);
        s.event("await", "await 返回后取得两个片段并计算总和", 16, Map.of("count", latch.getCount(), "sum", sum));
        latch.countDown();
        s.event("extra", "计数到零后再次 countDown 仍为零", 17, Map.of("count", latch.getCount(), "sum", sum));
    }

    static void barrier(ConcurrencyScope s) throws Exception {
        var phases = new AtomicInteger();
        var barrier = new CyclicBarrier(2, () -> {
            int phase = phases.incrementAndGet();
            s.event("trip", "最后到达的参与者执行屏障动作，完成第 " + phase + " 轮", 6, Map.of("phase", phase));
        });
        ConcurrencyScope.Action work = () -> {
            for (int round = 1; round <= 2; round++) {
                s.event("arrive", "准备进入第 " + round + " 轮屏障", 10, Map.of("round", round, "phase", phases.get()));
                int index = barrier.await(2, SECONDS);
                s.event("pass", "通过第 " + round + " 轮屏障，返回到达索引 " + index, 11,
                        Map.of("round", round, "index", index, "phase", phases.get()));
            }
        };
        Thread a = s.actor("参与者-A", work);
        Thread b = s.actor("参与者-B", work);
        s.event("init", "两名参与者重复使用同一个屏障两轮", 5, Map.of("parties", barrier.getParties()));
        a.start();
        b.start();
        s.join(a, b);
        s.event("done", "两轮都已通过，无需手动 reset", 17,
                Map.of("phase", phases.get(), "waiting", barrier.getNumberWaiting(), "broken", barrier.isBroken()));
    }

    static void semaphore(ConcurrencyScope s) throws Exception {
        var gate = new Semaphore(2, true);
        var holding = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        Thread a = s.actor("访问者-A", () -> {
            gate.acquire();
            try {
                s.event("acquire", "A 进入，共有两份许可正在使用", 9, Map.of("available", gate.availablePermits()));
                holding.countDown();
                finish.await();
            } finally {
                gate.release();
            }
        });
        Thread b = s.actor("访问者-B", () -> {
            gate.acquire();
            try {
                s.event("acquire", "B 取得主线程归还的许可", 13, Map.of("available", gate.availablePermits()));
            } finally {
                gate.release();
            }
        });
        s.event("init", "创建带两份许可的公平信号量", 4, Map.of("available", gate.availablePermits()));
        gate.acquire();
        try {
            s.event("acquire", "主线程先占用一份许可", 15, Map.of("available", gate.availablePermits()));
            a.start();
            s.await(holding);
            b.start();
            s.until(gate::hasQueuedThreads, "B 排队等待许可");
            s.state(b, Thread.State.WAITING);
            s.event("queued", "许可已用尽，B 排队等待。主线程即将归还许可", 17,
                    Map.of("available", gate.availablePermits(), "queued", gate.getQueueLength()));
        } finally {
            gate.release();
        }
        s.join(b);
        finish.countDown();
        s.join(a);
        s.event("done", "所有成功的 acquire 都已配对 release", 20, Map.of("available", gate.availablePermits()));
    }

    static void threadLocal(ConcurrencyScope s) throws Exception {
        var user = new ThreadLocal<String>();
        try (var single = s.executor(1)) {
            s.event("init", "只创建一个工作线程，连续处理三个任务", 5, Map.of("workers", 1));
            single.submit(() -> {
                user.set("林同学");
                s.event("set", "任务一设置上下文，故意省略清理以观察后果", 7,
                        Map.of("value", user.get(), "id", Thread.currentThread().threadId()));
            }).get(2, SECONDS);
            single.submit(() -> {
                try {
                    String inherited = user.get();
                    s.event("stale", "任务二复用了同一工作线程，读到前一个任务留下的数据", 10,
                            Map.of("value", String.valueOf(inherited), "id", Thread.currentThread().threadId()));
                    user.set("周同学");
                } finally {
                    user.remove();
                    s.event("remove", "在 finally 中移除本线程的条目", 12, Map.of("id", Thread.currentThread().threadId()));
                }
            }).get(2, SECONDS);
            single.submit(() -> {
                try {
                    String now = user.get();
                    s.event("clean", "任务三读取到默认值 null", 15,
                            Map.of("value", String.valueOf(now), "id", Thread.currentThread().threadId()));
                } finally {
                    user.remove();
                }
            }).get(2, SECONDS);
        }
        s.event("done", "工作线程已退出，本次上下文已清理", 17, Map.of("closed", true));
    }

    static void futures(ConcurrencyScope s) throws Exception {
        try (var pool = s.executor(2)) {
            s.event("init", "为异步阶段显式指定两个工作线程", 4, Map.of("workers", 2));
            var left = CompletableFuture.supplyAsync(() -> {
                int value = 7;
                s.event("supply", "异步读取初始值", 6, Map.of("value", value));
                return value;
            }, pool).thenApplyAsync(value -> {
                int product = value * 6;
                s.event("map", "依赖上一个结果，执行乘法", 7, Map.of("value", value, "product", product));
                return product;
            }, pool);
            var right = CompletableFuture.supplyAsync(() -> {
                s.event("supply", "另一条独立分支返回 8", 8, Map.of("value", 8));
                return 8;
            }, pool);
            var sum = left.thenCombine(right, (a, b) -> {
                s.event("combine", "两条分支都正常完成，合并结果", 9, Map.of("a", a, "b", b, "sum", a + b));
                return a + b;
            });
            var broken = sum.<Integer>thenApply(value -> {
                throw new IllegalArgumentException("演示异常");
            });
            int fallback = broken.exceptionally(error -> {
                s.event("recover", "异常分支被 exceptionally 转成备用值", 13,
                        Map.of("error", error.getClass().getSimpleName(), "fallback", -1));
                return -1;
            }).get(2, SECONDS);
            s.event("result", "上游正常结果不受下游异常影响", 14,
                    Map.of("sum", sum.get(2, SECONDS), "exceptional", broken.isCompletedExceptionally(), "fallback", fallback));
        }
    }
}
