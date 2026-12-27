import type { Lesson } from '../types'
import { step } from './concurrencyModels'

export const threadLessons: Lesson[] = [
  {
    id: 'thread-create', group: 'concurrency', title: '线程创建与生命周期',
    summary: '创建一个计算线程，把结果写回数组。对照 start、run 和 join 的职责，再看看同一个 Thread 能否重启。',
    reference: { path: 'java/lang/Thread.java', symbol: 'start() · join()', line: 1521 },
    source: `import java.lang.Thread; // 显式写出线程类型，它本来就属于默认导入的 java.lang
class Demo { // 线程对象和它运行的任务是两个概念
    public static void main(String[] args) throws Exception { // 主线程启动实验
        int[] result = {0}; // 用数组保存需要跨线程传递的一个数
        Thread t = new Thread(() -> { // 创建平台线程，暂时没有执行任务
            System.out.println(Thread.currentThread().getName()); // 输出真正执行任务的线程名
            result[0] = 6 * 7; // 在子线程里写入计算结果
        }, "计算线程"); // 给线程一个便于诊断的名字
        t.start(); // 请求 JVM 调度执行 run
        t.join(); // 等待线程终止，成功返回后可以看到它的写入
        System.out.println(result[0]); // 输出 42
        try { t.start(); } // 同一个 Thread 对象已经启动过
        catch (IllegalThreadStateException e) { System.out.println("不能重启"); } // 捕获预期异常
    } // 主线程结束
} // 示例结束`,
    steps: [
      step(5, '构造 Thread，只保存任务与名称', { result: 0, isAlive: false }, '主线程', { 主线程: 'RUNNABLE', 计算线程: 'NEW' }),
      step(9, '调用 start，计算线程可以被调度', { result: 0, isAlive: true }, '主线程', { 主线程: 'RUNNABLE', 计算线程: 'RUNNABLE' }),
      step(7, '计算线程写入结果', { result: 42, isAlive: true }, '计算线程', { 主线程: 'WAITING', 计算线程: 'RUNNABLE' }),
      step(10, 'join 返回，结果可见', { result: 42, isAlive: false }, '主线程', { 主线程: 'RUNNABLE', 计算线程: 'TERMINATED' }),
      step(12, '第二次 start 会抛出 IllegalThreadStateException', { result: 42, isAlive: false }, '主线程', { 主线程: 'RUNNABLE', 计算线程: 'TERMINATED' }),
    ],
    conclusion: 'Thread 对象的生命周期只能启动一次。任务逻辑可以复用，若要再次并发执行，可以用新线程或把任务交给执行器。join 成功确认终止时还提供可见性保证。',
    questions: [
      ['直接调用 t.run() 会发生什么？', '对于这里的普通平台线程，它按普通方法在调用者上执行，不会创建新的执行路径。Thread.start() 才使 JVM 调度新线程。'],
      ['调用 start 后，主线程一定先执行下一行吗？', '不保证。调度器可能让子线程先执行，甚至在主线程继续之前就完成全部计算。'],
      ['join 被中断后能直接使用结果吗？', '若抛出 InterruptedException，不能据此断定目标已经结束。应选择取消、继续等待或采用其他正确的交接方式。'],
    ],
    pitfalls: ['刚构造的线程和已经终止的线程，isAlive 都可能为 false。', '不要用固定的 sleep 猜测子线程何时完成。'],
  },
  {
    id: 'synchronized', group: 'concurrency', title: 'synchronized 监视器',
    summary: '外层和内层同步块使用同一把锁。离开内层之后，另一个线程何时才能进入？通过 BLOCKED 状态和计数变化验证。',
    reference: { path: 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.1', symbol: 'JLS 21 §17.1 · Synchronization' },
    source: `import java.util.concurrent.TimeUnit; // 只用于限制状态采样时间
class Demo { // 两个线程共享一把监视器锁
    public static void main(String[] args) throws Exception { // 主线程先进入外层同步块
        Object gate = new Object(); // 两个执行路径必须使用同一个对象
        int[] count = {0}; // 计数器由 gate 保护
        Thread t = new Thread(() -> { // 创建竞争者
            synchronized (gate) { // 申请 gate 对应的监视器
                count[0]++; // 持锁执行第二次增量
            } // 退出临界区
        }, "竞争者"); // 线程准备完成
        synchronized (gate) { // 主线程先取得 gate
            synchronized (gate) { // 同一个线程允许重入
                count[0]++; // 完成第一次增量
            } // 退出内层，外层仍持有监视器
            t.start(); long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(1); // 启动竞争者并限制采样时长
            while (t.getState() != Thread.State.BLOCKED && System.nanoTime() < end) Thread.sleep(1); // 等待观察到阻塞
        } // 退出最外层，竞争者才有机会获得 gate
        t.join(); System.out.println(count[0]); // 最终输出 2
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(11, '主线程获得 gate', { count: 0, holdsLock: true, depth: 1 }, '主线程', { 主线程: 'RUNNABLE', 竞争者: 'NEW' }),
      step(13, '同一个线程重入，计数加一', { count: 1, holdsLock: true, depth: 2 }),
      step(16, '只退出了一层，竞争者还不能进入', { count: 1, holdsLock: true, depth: 1 }, '主线程', { 主线程: 'RUNNABLE', 竞争者: 'BLOCKED' }),
      step(8, '最外层已经退出，竞争者获得 gate', { count: 2, holdsLock: true, depth: 1 }, '竞争者', { 主线程: 'WAITING', 竞争者: 'RUNNABLE' }),
      step(18, '两个线程的增量均已生效', { count: 2, holdsLock: false, depth: 0 }, '主线程', { 主线程: 'RUNNABLE', 竞争者: 'TERMINATED' }),
    ],
    conclusion: '同一线程可重复进入同一监视器。退出最外层后其他竞争者才有机会进入。一次解锁与后续对同一监视器的加锁建立可见性关系。教学步骤中的 depth 是推导值，真实实验通过 holdsLock 和线程状态验证。',
    questions: [
      ['静态同步方法和实例同步方法使用什么锁？', '静态同步方法锁定声明类对应的 Class 对象，实例同步方法锁定接收者 this。使用不同监视器就不会形成这里的互斥。'],
      ['同步块内部抛出异常会泄漏监视器吗？', '无论同步块正常结束还是异常退出，离开对应作用域时都会释放这一层持有。业务数据能否保持一致仍取决于异常处理。'],
    ],
    pitfalls: ['Thread.sleep 不释放已经持有的监视器。', '把需要同一把锁保护的操作分别放在两个新建的 Object 上，无法获得共同互斥。'],
  },
  {
    id: 'reentrant-lock', group: 'concurrency', title: 'ReentrantLock 可重入锁',
    summary: '主线程连续加锁两次。跟踪持有次数，比较竞争者 tryLock 的立即返回与 lockInterruptibly 的排队等待。',
    reference: { path: 'java/util/concurrent/locks/ReentrantLock.java', symbol: 'Sync.tryRelease · lockInterruptibly', line: 172 },
    source: `import java.util.concurrent.locks.ReentrantLock; // 显式的可重入互斥锁
class Demo { // 对比两种获取方式
    public static void main(String[] args) throws Exception { // 主线程负责控制重入层数
        var lock = new ReentrantLock(); // 默认使用非公平策略
        Thread t = new Thread(() -> { // 创建竞争者
            try { // 处理可中断获取
                if (lock.tryLock()) lock.unlock(); // 立即尝试，成功时也要释放
                lock.lockInterruptibly(); // 获取不到时可进入同步队列
                try { System.out.println(lock.getHoldCount()); } finally { lock.unlock(); } // 取得后持有一次
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 处理中断
        }, "竞争者"); // 定义竞争者结束
        lock.lock(); // 主线程持有一次
        try { // 外层释放由 finally 保证
            lock.lock(); // 同一线程重入，持有两次
            try { t.start(); queued(lock, t); } // 启动竞争者，等它进入同步队列
            finally { lock.unlock(); } // 只释放内层的一次
            System.out.println(lock.getHoldCount()); // 仍然持有一次
        } finally { lock.unlock(); } // 完全释放，允许竞争者取锁
        t.join(); System.out.println(lock.isLocked()); // 竞争者也已释放，输出 false
    } // 主流程结束
    static void queued(ReentrantLock lock, Thread t) throws InterruptedException { // 仅用于教学监控
        long end = System.nanoTime() + 1_000_000_000L; // 最长观察一秒
        while (!lock.hasQueuedThread(t) && System.nanoTime() < end) Thread.sleep(1); // 有界采样
    } // 辅助方法结束
} // 示例结束`,
    steps: [
      step(12, '第一次加锁', { holdCount: 1, queued: 0 }),
      step(14, '同一线程再次加锁', { holdCount: 2, queued: 0 }),
      step(7, '竞争者立即尝试失败，自己持有次数为 0', { holdCount: 0, tryLock: false }, '竞争者', { 主线程: 'RUNNABLE', 竞争者: 'RUNNABLE' }),
      step(15, '竞争者进入同步队列', { holdCount: 2, queued: 1 }, '主线程', { 主线程: 'RUNNABLE', 竞争者: 'WAITING' }),
      step(17, '主线程释放一次，仍持有一次', { holdCount: 1, queued: 1 }, '主线程', { 主线程: 'RUNNABLE', 竞争者: 'WAITING' }),
      step(9, '完全释放后，竞争者重新竞争并成功', { holdCount: 1, queued: 0 }, '竞争者', { 主线程: 'WAITING', 竞争者: 'RUNNABLE' }),
      step(19, '竞争者也已退出临界区', { holdCount: 0, locked: false }),
    ],
    conclusion: 'getHoldCount 查询的是调用线程自己的持有次数。每次成功加锁都要在同一个线程里配对释放。最后一次 unlock 才使锁对其他线程可用。',
    questions: [
      ['lockInterruptibly 被中断后要不要 unlock？', '若获取过程因中断抛出异常，本次没有成功获得锁，不能为这次尝试执行 unlock。通常把加锁放在 try 之前。'],
      ['这里的等待者为什么常显示 WAITING？', 'ReentrantLock 由 AQS 支持，等待线程可通过 LockSupport.park 停泊。BLOCKED 是 Java 对等待监视器进入的专门分类。'],
    ],
    pitfalls: ['getQueueLength 是估计值，不能充当业务正确性的判据。', '锁的可重入性不能消除多把锁之间的循环等待。'],
  },
  {
    id: 'fair-lock', group: 'concurrency', title: '公平锁与非公平锁',
    summary: '让 A 先排队、B 后排队。持锁的主线程释放后立刻再试一次，比较两种策略下谁先取得锁。多次运行可看到调度差异。',
    reference: { path: 'java/util/concurrent/locks/ReentrantLock.java', symbol: 'NonfairSync · FairSync · tryLock(long, TimeUnit)', line: 253 },
    source: `import java.util.*; import java.util.concurrent.*; import java.util.concurrent.locks.*; // 队列观察、定时尝试与执行列表
class Demo { // 比较两个独立的锁对象
    public static void main(String[] args) throws Exception { // 在同一 JVM 中依次试验
        for (boolean fair : new boolean[]{true, false}) { // 公平与非公平各一次
            var lock = new ReentrantLock(fair); // 指定策略
            var order = new ArrayList<String>(); // 仅在持锁时更新顺序
            lock.lock(); // 先占住锁，使 A、B 能按序排队
            Runnable job = () -> { lock.lock(); // 每位等待者正常竞争
                try { order.add(Thread.currentThread().getName()); } finally { lock.unlock(); } }; // 在临界区记录名字
            Thread a = new Thread(job, "A"), b = new Thread(job, "B"); // 定义两名参与者
            try { a.start(); queued(lock, a); // A 先进入队列
                b.start(); queued(lock, b); // B 后进入队列
            } finally { lock.unlock(); } // 释放并马上尝试重新获取
            if (lock.tryLock(0, TimeUnit.NANOSECONDS)) { // 零时限的重载仍会遵守公平策略
                try { order.add("主线程"); } finally { lock.unlock(); } // 抢到才写入顺序
            } // 超时失败时无需释放
            a.join(); b.join(); System.out.println(fair + " " + order); // 读取本轮实际顺序
        } // 切换到下一种策略
    } // 两轮结束
    static void queued(ReentrantLock lock, Thread t) throws InterruptedException { // 仅用于控制教学时序
        long end = System.nanoTime() + 1_000_000_000L; // 最长等待一秒
        while (!lock.hasQueuedThread(t) && System.nanoTime() < end) Thread.sleep(1); // 轮询目标是否已入队
        if (!lock.hasQueuedThread(t)) throw new AssertionError("未观察到排队"); // 不在条件不成立时下结论
    } // 辅助方法结束
} // 示例结束`,
    steps: [
      step(11, '公平锁先让 A 排队', { fair: true, queued: 1 }, '主线程', { 主线程: 'RUNNABLE', A: 'WAITING', B: 'NEW' }),
      step(12, 'B 排在 A 后面', { fair: true, queued: 2 }, '主线程', { 主线程: 'RUNNABLE', A: 'WAITING', B: 'WAITING' }),
      step(14, '一种调度中，已有排队前驱，主线程的零时限尝试失败', { fair: true, lateAcquired: false }),
      step(17, 'A、B 依次取得锁', { fair: true, order: 'A → B' }),
      step(12, '换成非公平锁，仍让 A、B 先排队', { fair: false, queued: 2 }, '主线程', { 主线程: 'RUNNABLE', A: 'WAITING', B: 'WAITING' }),
      step(14, '示例选择一次允许插队的调度，主线程先取到锁', { fair: false, lateAcquired: true }),
      step(17, '本例的顺序只是非公平锁可能出现的一种', { fair: false, order: '主线程 → A → B' }),
    ],
    conclusion: '公平策略在竞争时倾向于等待最久的线程。非公平策略允许后来者抢先成功，但不要求每次出现插队。零时限的定时重载与无参 tryLock 的公平性契约不同。',
    questions: [
      ['公平锁为什么也可能看到主线程重新取锁？', '主线程重新尝试时，A、B 可能已经执行完毕。要结合临界区记录的完整顺序判断，不能只看 tryLock 的布尔值。'],
      ['把代码改成无参 tryLock 会有什么影响？', '无参 tryLock 在锁可用时允许直接获取，即使这个锁被配置为公平。若要尊重公平策略，可使用这里的定时重载。'],
    ],
    pitfalls: ['锁公平性不等于操作系统对线程的调度公平性。', '一轮 A、B 顺序相同无法证明两种策略等价。测吞吐量需要另建可重复的基准。'],
  },
  {
    id: 'virtual-thread', group: 'concurrency', title: '虚拟线程',
    summary: '用四个虚拟线程同时等待一扇闸门。观察 isVirtual、threadId 和各自的状态，区分 Java 线程身份与载体线程调度。',
    reference: { path: 'java/lang/VirtualThread.java', symbol: 'park() · Thread.ofVirtual()', line: 581 },
    resource: '限 4 个虚拟任务。JVM 内部调度器的载体线程另计。这里观察虚拟线程本身，没有采集载体绑定关系。',
    source: `import java.util.concurrent.CountDownLatch; // 用两个闸门控制虚拟任务到达和继续
class Demo { // JDK 21 可以直接使用正式版虚拟线程 API
    public static void main(String[] args) throws Exception { // 主线程保留每个任务的句柄
        var ready = new CountDownLatch(4); // 确认四个任务已经开始
        var release = new CountDownLatch(1); // 一个信号释放所有等待者
        Thread[] tasks = new Thread[4]; // 限制演示任务数量
        for (int i = 0; i < 4; i++) tasks[i] = Thread.ofVirtual().name("虚拟-" + i).unstarted(() -> { // 构造虚拟线程
            Thread self = Thread.currentThread(); System.out.println(self.isVirtual()); // 由线程自身核验身份
            ready.countDown(); // 到达后通知主线程
            try { release.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 等待统一信号
            System.out.println(self.threadId()); // 恢复后仍是同一个虚拟线程
        }); // 四个任务构造完毕
        for (Thread t : tasks) t.start(); // 启动虚拟线程
        ready.await(); // 等到所有任务至少运行到计数点
        for (Thread t : tasks) System.out.println(t.getState()); // 直接读取句柄，采样时状态可能仍在变化
        release.countDown(); // 让所有任务继续
        for (Thread t : tasks) t.join(); // 显式等待，避免主线程过早结束
    } // 所有任务结束
} // 示例结束`,
    steps: [
      step(7, '构建四个还没有启动的虚拟线程', { created: 4 }, '主线程', { 主线程: 'RUNNABLE', A: 'NEW', B: 'NEW', C: 'NEW', D: 'NEW' }),
      step(8, '其中一个任务执行 isVirtual', { virtual: true }, 'A', { A: 'RUNNABLE', B: 'RUNNABLE', C: 'RUNNABLE', D: 'RUNNABLE' }),
      step(15, '四个线程都到达闸门，等待释放', { waiting: 4 }, '主线程', { 主线程: 'RUNNABLE', A: 'WAITING', B: 'WAITING', C: 'WAITING', D: 'WAITING' }),
      step(16, '闸门打开，调度器逐个恢复任务', { released: true }, '主线程', { 主线程: 'RUNNABLE', A: 'RUNNABLE', B: 'WAITING', C: 'WAITING', D: 'WAITING' }),
      step(17, '主线程确认全部退出', { alive: 0 }, '主线程', { 主线程: 'RUNNABLE', A: 'TERMINATED', B: 'TERMINATED', C: 'TERMINATED', D: 'TERMINATED' }),
    ],
    conclusion: '虚拟线程是由 JVM 调度的轻量线程。等待许多常见阻塞操作时可以卸载载体，让载体去运行别的任务。仅有 WAITING 的快照还不足以证明某次卸载已经发生。',
    questions: [
      ['虚拟线程能让一个 CPU 密集型循环变快吗？', '单次运算仍消耗 CPU。虚拟线程主要降低大量并发阻塞任务的线程成本，计算密集型并行度仍受处理器限制。'],
      ['为什么 JMX 线程总数和画面里的四个虚拟线程对不上？', 'JDK 21 的 ThreadMXBean 监控平台线程。本例直接保存 Thread 句柄并读取虚拟线程状态，二者统计范围不同。'],
      ['为什么这里仍显式 join？', '虚拟线程是守护线程。只剩守护线程时 JVM 可以退出，应用应明确管理任务完成和取消。'],
    ],
    pitfalls: ['在 JDK 21 中，持有 synchronized 监视器时发生一些阻塞操作可能固定载体。其他 JDK 版本的行为应另查实现。', '虚拟线程价格低并不会增加数据库连接数。访问稀缺资源仍需并发限制。'],
  },
]
