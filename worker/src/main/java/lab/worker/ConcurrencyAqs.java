package lab.worker;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.locks.AbstractQueuedSynchronizer;

/**
 * Uses two user-defined synchronizers. Queue samples come from the supported observer methods;
 * no private Node fields or legacy waitStatus layout are inferred from a park.
 */
final class ConcurrencyAqs {
    private ConcurrencyAqs() {}

    private static final class Sync extends AbstractQueuedSynchronizer {
        final boolean shared;
        final ConditionObject condition = new ConditionObject();
        boolean ready;

        Sync(boolean shared) {
            this.shared = shared;
            setState(shared ? 2 : 0);
        }

        @Override protected boolean tryAcquire(int ignored) {
            if (!compareAndSetState(0, 1)) return false;
            setExclusiveOwnerThread(Thread.currentThread());
            return true;
        }

        @Override protected boolean isHeldExclusively() {
            return getExclusiveOwnerThread() == Thread.currentThread();
        }

        @Override protected boolean tryRelease(int ignored) {
            if (!isHeldExclusively()) throw new IllegalMonitorStateException();
            setExclusiveOwnerThread(null);
            setState(0);
            return true;
        }

        @Override protected int tryAcquireShared(int permits) {
            for (int retry = 0; retry < 32; ++retry) {
                int old = getState();
                int after = old - permits;
                if (after < 0 || compareAndSetState(old, after)) return after;
            }
            throw new IllegalStateException("共享获取超过本实验的重试预算");
        }

        @Override protected boolean tryReleaseShared(int permits) {
            for (int retry = 0; retry < 32; ++retry) {
                int old = getState();
                if (compareAndSetState(old, old + permits)) return true;
            }
            throw new IllegalStateException("共享释放超过本实验的重试预算");
        }

        void sample(ConcurrencyScope s, String kind, String message, int line) {
            var view = new LinkedHashMap<String, Object>();
            Thread owner = getExclusiveOwnerThread();
            int state = getState();
            String mode = shared ? "shared" : "exclusive";
            // The API does not promise queue order. These schedules admit at most one waiter per queue.
            List<String> queue = getQueuedThreads().stream().map(s::name).toList();
            List<String> waiting = isHeldExclusively()
                    ? getWaitingThreads(condition).stream().map(s::name).toList() : List.of();
            view.put("state", state);
            view.put("mode", mode);
            view.put("owner", owner == null ? null : s.name(owner));
            view.put("queue", queue);
            view.put("condition", waiting);
            s.observe(Thread.currentThread(), kind, message, line,
                    Map.of("state", state, "mode", mode, "owner", owner == null ? "无" : s.name(owner),
                            "queued", queue.size(), "condition", waiting.size()), view);
        }
    }

    static void experiment(ConcurrencyScope s) throws Exception {
        exclusive(s);
        shared(s);
    }

    private static void exclusive(ConcurrencyScope s) throws Exception {
        Sync mutex = new Sync(false);
        mutex.sample(s, "init", "自定义不可重入互斥器，state 为 0 表示空闲", 24);
        var preparing = new CountDownLatch(1);
        Thread cancelled = s.actor("取消者", () -> {
            boolean success = mutex.tryAcquire(1);
            mutex.sample(s, "cas-failed", "直接尝试 CAS(0, 1) 返回 " + success + "，改用可中断获取", 27);
            if (success) throw new AssertionError("主线程应持有互斥器");
            try {
                mutex.acquireInterruptibly(1);
                mutex.release(1);
                throw new AssertionError("预期中断等待");
            } catch (InterruptedException expected) {
                mutex.sample(s, "cancel", "中断使 acquireInterruptibly 抛出异常，等待者离开队列", 29);
            }
        });
        Thread waiter = s.actor("等待者", () -> {
            mutex.acquireInterruptibly(1);
            try {
                mutex.sample(s, "acquire", "重新竞争成功，等待者现在持有互斥器", 35);
                preparing.countDown();
                while (!mutex.ready) mutex.condition.await();
                mutex.sample(s, "resume", "await 在重新取得互斥器后返回，检查条件成立", 37);
            } finally {
                mutex.release(1);
            }
        });
        mutex.acquire(1);
        try {
            mutex.sample(s, "acquire", "主线程 CAS 成功，state 从 0 变为 1", 25);
            cancelled.start();
            s.until(() -> mutex.isQueued(cancelled), "取消者入队");
            s.state(cancelled, Thread.State.WAITING);
            mutex.sample(s, "enqueue", "取消者在同步队列内，已观察到 WAITING", 31);
            cancelled.interrupt();
            s.join(cancelled);
            waiter.start();
            s.until(() -> mutex.isQueued(waiter), "等待者入队");
            s.state(waiter, Thread.State.WAITING);
            mutex.sample(s, "enqueue", "另一个等待者排队，主线程即将释放互斥器", 40);
        } finally {
            mutex.release(1);
        }
        s.await(preparing);
        // Only succeeds after await has registered the condition waiter and released the mutex.
        mutex.acquireInterruptibly(1);
        try {
            s.state(waiter, Thread.State.WAITING);
            mutex.sample(s, "condition-wait", "等待者调用 await 释放互斥器，主线程重获后检查条件队列", 42);
            mutex.ready = true;
            mutex.condition.signal();
            mutex.sample(s, "signal", "signal 使节点转入同步队列，主线程仍然持有互斥器", 44);
        } finally {
            mutex.release(1);
        }
        s.join(waiter);
        mutex.sample(s, "release", "双方已释放互斥器，同步队列没有等待者", 46);
    }

    private static void shared(ConcurrencyScope s) throws Exception {
        Sync permits = new Sync(true);
        var acquired = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        Thread a = s.actor("读者-A", () -> {
            permits.acquireSharedInterruptibly(1);
            try {
                permits.sample(s, "shared-acquire", "第一名读者取得剩下的一份许可", 52);
                acquired.countDown();
                finish.await();
            } finally {
                permits.releaseShared(1);
            }
        });
        Thread b = s.actor("读者-B", () -> {
            permits.acquireSharedInterruptibly(1);
            try {
                permits.sample(s, "shared-acquire", "释放许可后，第二名读者竞争成功", 56);
            } finally {
                permits.releaseShared(1);
            }
        });
        permits.sample(s, "shared-init", "切换到另一个同步器，state 表示剩余许可数", 47);
        permits.acquireShared(1);
        try {
            permits.sample(s, "shared-acquire", "主线程取走一份许可，仍允许其他线程共享", 48);
            a.start();
            s.await(acquired);
            b.start();
            s.until(() -> permits.isQueued(b), "共享等待者入队");
            s.state(b, Thread.State.WAITING);
            permits.sample(s, "shared-queue", "许可不足，第二名读者入队等待。主线程即将归还许可", 58);
        } finally {
            permits.releaseShared(1);
        }
        s.join(b);
        permits.sample(s, "shared-release", "第二名读者已归还许可，第一名仍持有一份", 59);
        finish.countDown();
        s.join(a);
        permits.sample(s, "shared-release", "全部许可归还，state 回到 2", 60);
    }
}
