package lab.worker;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Phaser;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicStampedReference;
import java.util.concurrent.locks.LockSupport;

import static java.util.concurrent.TimeUnit.SECONDS;

final class ConcurrencyMemory {
    private ConcurrencyMemory() {}

    /** The gates prescribe the interleaving. Every CAS result and observed value comes from AtomicInteger. */
    static void cas(ConcurrencyScope s) throws Exception {
        var value = new AtomicInteger();
        var aRead = new CountDownLatch(1);
        var bRead = new CountDownLatch(1);
        var aDone = new CountDownLatch(1);
        List<Map<String, Object>> attempts = new ArrayList<>();
        Thread a = s.actor("A", () -> {
            int expected = value.get();
            attempts.add(attempt("A", expected, "pending"));
            comparison(s, value, attempts, "read", "A 保存快照，准备写入 " + (expected + 1), 8, expected);
            aRead.countDown();
            s.await(bRead);
            boolean ok = value.compareAndSet(expected, expected + 1);
            attempts.set(0, attempt("A", expected, ok ? "success" : "failure"));
            comparison(s, value, attempts, "cas", "A 的 CAS 返回 " + ok, 10, expected);
            aDone.countDown();
        });
        Thread b = s.actor("B", () -> {
            s.await(aRead);
            int expected = value.get();
            attempts.add(attempt("B", expected, "pending"));
            comparison(s, value, attempts, "read", "B 在 A 提交前读到同一个值", 15, expected);
            bRead.countDown();
            s.await(aDone);
            boolean ok = value.compareAndSet(expected, expected + 1);
            attempts.set(1, attempt("B", expected, ok ? "success" : "failure"));
            comparison(s, value, attempts, "cas", "B 用旧快照比较，CAS 返回 " + ok, 17, expected);
            if (!ok) {
                int fresh = value.get();
                attempts.add(attempt("B", fresh, "pending"));
                comparison(s, value, attempts, "retry", "B 重新读取实际值，重算目标值", 19, fresh);
                boolean retried = value.compareAndSet(fresh, fresh + 1);
                attempts.set(2, attempt("B", fresh, retried ? "success" : "failure"));
                comparison(s, value, attempts, "cas", "B 重试一次，CAS 返回 " + retried, 20, fresh);
            }
        });
        comparison(s, value, attempts, "init", "两个线程各尝试将原子计数器加一，用闸门控制读写顺序", 4, null);
        a.start();
        b.start();
        s.join(a, b);
        comparison(s, value, attempts, "result", "一次比较失败没有覆盖新值，两个增量都已保留", 24, null);
    }

    private static Map<String, Object> attempt(String actor, int expected, String result) {
        return Map.of("actor", actor, "expected", expected, "next", expected + 1, "result", result);
    }

    private static void comparison(ConcurrencyScope s, AtomicInteger value, List<Map<String, Object>> attempts,
                                   String kind, String msg, int line, Integer expected) {
        int actual = value.get();
        long success = attempts.stream().filter(e -> "success".equals(e.get("result"))).count();
        long failures = attempts.stream().filter(e -> "failure".equals(e.get("result"))).count();
        // Only the actor holding a local snapshot has an expected CAS operand.
        var vars = expected == null
                ? Map.of("value", actual, "successes", success, "failures", failures)
                : Map.of("value", actual, "expected", expected, "successes", success, "failures", failures);
        s.observe(Thread.currentThread(), kind, msg, line, vars,
                Map.of("value", actual, "attempts", List.copyOf(attempts)));
    }

    static void aba(ConcurrencyScope s) throws Exception {
        var plain = new AtomicReference<>("A");
        var stamped = new AtomicStampedReference<>("A", 0);
        String before = plain.get();
        int[] version = new int[1];
        String observed = stamped.get(version);
        Thread modifier = s.actor("修改者", () -> {
            boolean p1 = plain.compareAndSet("A", "B");
            boolean v1 = stamped.compareAndSet("A", "B", 0, 1);
            s.event("replace", "第一次更换引用，版本号也递增", 10,
                    Map.of("plain", plain.get(), "stamped", stamped.getReference(), "version", stamped.getStamp(), "both", p1 && v1));
            boolean p2 = plain.compareAndSet("B", "A");
            boolean v2 = stamped.compareAndSet("B", "A", 1, 2);
            s.event("restore", "恢复同一个 A 引用，版本号保留修改痕迹", 12,
                    Map.of("plain", plain.get(), "stamped", stamped.getReference(), "version", stamped.getStamp(), "both", p2 && v2));
        });
        s.event("read", "主线程读到同一个引用及初始版本号", 8,
                Map.of("plain", before, "stamped", observed, "version", version[0]));
        modifier.start();
        s.join(modifier);
        boolean ok = plain.compareAndSet(before, "C");
        s.event("plain-cas", "只比较引用，旧快照仍匹配，更新返回 " + ok, 15,
                Map.of("plain", plain.get(), "stamped", stamped.getReference(), "version", stamped.getStamp(), "plainCAS", ok));
        boolean guarded = stamped.compareAndSet(observed, "C", version[0], version[0] + 1);
        s.event("stamped-cas", "同时比较引用与版本号，更新返回 " + guarded, 16,
                Map.of("plain", plain.get(), "stamped", stamped.getReference(), "version", stamped.getStamp(),
                        "expectedVersion", version[0], "plainCAS", ok, "stampedCAS", guarded));
    }

    static void atomic(ConcurrencyScope s) throws Exception {
        int[] plain = {0};
        var counter = new AtomicInteger();
        var bothRead = new CountDownLatch(2);
        ConcurrencyScope.Action increment = () -> {
            int before = plain[0];
            s.event("read", "拆开普通自增，先保存旧值", 8, Map.of("snapshot", before, "atomic", counter.get()));
            bothRead.countDown();
            s.await(bothRead);
            plain[0] = before + 1;
            int result = counter.incrementAndGet();
            s.event("increment", "普通写入使用各自的旧值，原子自增返回 " + result, 11,
                    Map.of("written", before + 1, "returned", result, "atomic", counter.get()));
        };
        Thread a = s.actor("A", increment);
        Thread b = s.actor("B", increment);
        s.event("init", "让 A 和 B 先读完普通计数器再分别写回", 6, Map.of("plain", plain[0], "atomic", counter.get()));
        a.start();
        b.start();
        s.join(a, b);
        s.event("result", "两次普通写入覆盖为同一个值，原子自增保留两次更新", 16,
                Map.of("plain", plain[0], "atomic", counter.get()));
    }

    private static final class Message {
        int payload;
        volatile boolean ready;
    }

    static void visibility(ConcurrencyScope s) throws Exception {
        Message message = new Message();
        var reading = new CountDownLatch(1);
        var report = new CountDownLatch(1);
        int[] received = {-1};
        Thread reader = s.actor("读者", () -> {
            long deadline = System.nanoTime() + SECONDS.toNanos(2);
            reading.countDown();
            while (!message.ready && System.nanoTime() < deadline) LockSupport.parkNanos(100_000L);
            if (!message.ready) throw new IllegalStateException("未能及时读取发布标志");
            // No instrumentation or other cross-thread synchronization between flag read and payload read.
            received[0] = message.payload;
            s.await(report);
            s.event("read", "读者先看到 ready 为真，再读取普通字段", 10,
                    Map.of("received", received[0], "ready", message.ready));
        });
        s.event("init", "普通数据字段与 volatile 发布标志", 6, Map.of("payload", message.payload, "ready", message.ready));
        reader.start();
        s.await(reading);
        message.payload = 42;
        message.ready = true;
        s.event("publish", "写入数据后发布 ready。读者在读取完数据后才等待记录许可", 13,
                Map.of("payload", message.payload, "ready", message.ready));
        report.countDown();
        s.join(reader);
        s.event("result", "发布成功。只有这个读写协议保证了先前数据的可见性", 14,
                Map.of("payload", message.payload, "received", received[0], "ready", message.ready));
    }

    static void handoff(ConcurrencyScope s) throws Exception {
        int[] box = {21};
        Thread child = s.actor("子线程", () -> {
            int observed = box[0];
            box[0] = observed * 2;
            s.event("compute", "子线程读到 start 之前写入的 21，随后写回两倍", 7,
                    Map.of("read", observed, "value", box[0]));
        });
        s.event("before-start", "主线程在启动前初始化普通数组", 4, Map.of("value", box[0]));
        child.start();
        s.join(child);
        int after = box[0];
        s.event("after-join", "主线程在 join 成功后读取子线程的写入", 11, Map.of("value", after));
    }

    private static final class Trial {
        int x;
        int y;
        volatile int vx;
        volatile int vy;
        int a;
        int b;
    }

    /** Store-buffering litmus. A barrier brackets each trial, never the two operations under test. */
    static void storeBuffering(ConcurrencyScope s) throws Exception {
        int rounds = 3072;
        for (boolean ordered : new boolean[]{false, true}) {
            var trial = new Trial();
            var gate = new Phaser(2);
            int[] results = new int[4];
            String label = ordered ? "volatile" : "普通";
            Thread a = s.actor(label + "-A", () -> {
                for (int i = 1; i <= rounds; i++) {
                    // B may have arrived early, but cannot enter the test until A has reset both fields.
                    trial.x = trial.y = trial.vx = trial.vy = 0;
                    sync(gate);
                    if (ordered) { trial.vx = 1; trial.a = trial.vy; }
                    else { trial.x = 1; trial.a = trial.y; }
                    sync(gate);
                    // B's register is now published. Only A counts results, before opening the next phase.
                    results[2 * trial.a + trial.b]++;
                    if (i == 1 || i % 512 == 0) {
                        s.event("sample", label + "字段已完成 " + i + " 轮，累计双方都读到 0 的次数为 " + results[0],
                                ordered ? 11 : 12, counts(label, i, results));
                    }
                }
            });
            Thread b = s.actor(label + "-B", () -> {
                for (int i = 0; i < rounds; i++) {
                    sync(gate);
                    if (ordered) { trial.vy = 1; trial.b = trial.vx; }
                    else { trial.y = 1; trial.b = trial.x; }
                    sync(gate);
                }
            });
            a.start();
            b.start();
            s.join(a, b);
            String note = ordered ? "两次 volatile 写分别先于本线程的 volatile 读，不能同时读到初值" :
                    results[0] > 0 ? "观察到双方都读到零。这个结果不能定位到某条机器指令" :
                            "本轮没有观察到双方同时读到零。有限次数无法证明该结果不可能";
            s.event("result", note, 23, counts(label, rounds, results));
        }
    }

    /** Short bounded spin for near-simultaneous arrivals. Park with a deadline on a busy or slow machine. */
    private static void sync(Phaser gate) throws InterruptedException, TimeoutException {
        int phase = gate.arrive();
        for (int i = 0; i < 128 && gate.getPhase() == phase; i++) Thread.onSpinWait();
        if (gate.awaitAdvanceInterruptibly(phase, 2, SECONDS) < 0) {
            throw new IllegalStateException("实验阶段已终止");
        }
    }

    private static Map<String, Object> counts(String label, int rounds, int[] results) {
        return Map.of("fields", label, "rounds", rounds, "00", results[0], "01", results[1],
                "10", results[2], "11", results[3]);
    }
}
