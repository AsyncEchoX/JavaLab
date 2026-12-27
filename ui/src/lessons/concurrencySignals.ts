import type { Lesson } from '../types'
import { step } from './concurrencyModels'

export const signalLessons: Lesson[] = [
  {
    id: 'condition', group: 'concurrency', title: 'Condition 等待与通知',
    summary: '让等待者在条件队列里暂停。主线程先修改 ready，再 signal。比较通知前后的条件等待人数和同步队列人数。',
    reference: { path: 'java/util/concurrent/locks/AbstractQueuedSynchronizer.java', symbol: 'ConditionObject.signal · await', line: 1689 },
    source: `import java.util.concurrent.*; import java.util.concurrent.locks.*; // 引入显式锁、条件对象与实验闸门
class Demo { // 一个等待者与一个通知者
    public static void main(String[] args) throws Exception { // 主线程负责发布业务条件
        var lock = new ReentrantLock(); // 共享状态由这把锁保护
        Condition changed = lock.newCondition(); // 在同一把锁上建立条件队列
        boolean[] ready = {false}; // 需要等待的业务状态
        var preparing = new CountDownLatch(1); // 只用来控制演示顺序
        Thread t = new Thread(() -> { // 创建等待者
            lock.lock(); // 必须先持有关联的锁
            try { preparing.countDown(); // 告知主线程，接下来检查条件
                while (!ready[0]) changed.await(); // 原子释放锁并等待，返回前重新取得锁
                System.out.println(lock.isHeldByCurrentThread()); // 返回后输出 true
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 响应取消
            finally { lock.unlock(); } // 退出时释放关联锁
        }); t.start(); preparing.await(); // 确保等待者已持锁进入检查
        lock.lock(); // 等待者调用 await 后，主线程才能成功进入
        try { ready[0] = true; // 在锁的保护下先修改业务条件
            changed.signal(); // 通知一个等待者，此时仍然持有锁
        } finally { lock.unlock(); } // 释放之后等待者才有机会重新获取
        t.join(); // 确认等待者已经正常退出
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(10, '等待者持锁检查 ready', { ready: false, held: true }, '等待者'),
      step(11, '条件不成立，加入条件队列并释放锁', { ready: false, condition: 1, queued: 0 }, '等待者', { 主线程: 'RUNNABLE', 等待者: 'WAITING' }),
      step(17, '主线程取得锁并修改条件', { ready: true, condition: 1, queued: 0 }, '主线程', { 主线程: 'RUNNABLE', 等待者: 'WAITING' }),
      step(18, '通知后等待者转到同步队列，主线程仍持锁', { ready: true, condition: 0, queued: 1 }, '主线程', { 主线程: 'RUNNABLE', 等待者: 'WAITING' }),
      step(12, '主线程释放后等待者重新取得锁', { ready: true, held: true }, '等待者', { 主线程: 'WAITING', 等待者: 'RUNNABLE' }),
    ],
    conclusion: 'Condition 把等待某个业务条件的线程与等待获取锁的线程区分开。signal 使等待者有资格再次竞争，await 返回时等待者已重新取得锁，随后仍需复查业务条件。',
    questions: [
      ['为什么检查条件要用 while？', '等待可能虚假唤醒，状态也可能被其他线程再次改变。每次取得锁后都要检查当前条件，只有条件成立才继续。'],
      ['一个 ReentrantLock 能有多个 Condition 吗？', '可以。例如有界队列可以分别维护 notEmpty 与 notFull，只唤醒正在等待对应条件的那类线程。'],
      ['先 signal 后 await 会保存通知吗？', '没有等待者时 signal 不会保存一次通知。正确性来自持锁维护的业务状态，例如这里的 ready。'],
    ],
    pitfalls: ['对这里的 ReentrantLock 条件对象调用 await 或 signal 必须持有关联锁。', 'signalAll 只是让全部等待者有机会重新竞争，不保证同时执行。'],
  },
  {
    id: 'lock-support', group: 'concurrency', title: 'LockSupport 停泊与许可',
    summary: '用 getBlocker 验证线程停在哪里，再唤醒它。接着连续发放两次许可，比较两次限时 park 的实际耗时。',
    reference: { path: 'java/util/concurrent/locks/LockSupport.java', symbol: 'unpark(Thread) · park(Object)', line: 176 },
    source: `import java.util.concurrent.atomic.AtomicBoolean; import java.util.concurrent.locks.LockSupport; // 许可机制与独立的业务条件
class Demo { // 对比先停泊和先发放许可
    public static void main(String[] args) throws Exception { // 主线程充当唤醒者
        var pass = new AtomicBoolean(); // 初始不允许通行
        Object reason = new Object(); // 作为停泊原因提供给诊断工具
        Thread t = new Thread(() -> { // 创建需要等待的线程
            Thread self = Thread.currentThread(); // 保存目标线程身份
            while (!pass.get() && !self.isInterrupted()) LockSupport.park(reason); // 业务条件不成立时才停泊
            if (!pass.get()) return; // 中断导致的返回不代表条件成立
            LockSupport.unpark(self); LockSupport.unpark(self); // 连续发两次许可，最多保留一个
            long begin = System.nanoTime(); // 在两次停泊之间不要插入其他可能阻塞的工作
            LockSupport.parkNanos(65_000_000L); long first = System.nanoTime(); // 通常立即消耗已有许可
            LockSupport.parkNanos(65_000_000L); long second = System.nanoTime(); // 无累积许可，通常会等待
            System.out.println((first - begin) + " / " + (second - first)); // 打印真实纳秒数
        }); // 实验线程定义完毕
        t.start(); long end = System.nanoTime() + 1_000_000_000L; // 限时观察停泊原因
        while (LockSupport.getBlocker(t) != reason && System.nanoTime() < end) Thread.sleep(1); // 确认已经停泊
        pass.set(true); // 先发布业务条件
        LockSupport.unpark(t); // 再给目标线程发放许可
        t.join(); // 确认任务结束
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(8, '检查 pass 后停泊', { pass: false, permit: 0 }, '停泊者', { 主线程: 'RUNNABLE', 停泊者: 'WAITING' }),
      step(17, '通过 getBlocker 观察停泊对象', { matchesBlocker: true }, '主线程', { 主线程: 'RUNNABLE', 停泊者: 'WAITING' }),
      step(19, '先设置条件，再发放许可', { pass: true, permit: 1 }, '主线程', { 主线程: 'RUNNABLE', 停泊者: 'RUNNABLE' }),
      step(10, '已恢复的线程给自己连续发两次许可，仍最多一个', { permit: 1 }, '停泊者'),
      step(12, '第一次限时 park 消耗这一个许可', { permit: 0 }, '停泊者'),
      step(13, '第二次限时 park 可以真正等待', { permit: 0 }, '停泊者', { 主线程: 'WAITING', 停泊者: 'TIMED_WAITING' }),
    ],
    conclusion: '每个线程最多携带一个可用许可。unpark 可以先于 park 发生，重复调用不会把许可累加。真实实验没有读取 JVM 内部许可位，只报告停泊原因和两次等待耗时，教学模型用 0、1 表示许可。',
    questions: [
      ['park 返回一定是其他线程调用了 unpark 吗？', '也可能发生中断、虚假返回或限时等待到期。因此要循环检查业务条件，并明确处理中断。'],
      ['park 会像 Object.wait 那样释放监视器吗？', '不会自动释放调用者持有的监视器。同步框架必须自行安排释放与重新获取，否则其他线程可能没有机会修改条件。'],
    ],
    pitfalls: ['unpark 只针对指定线程，不能替代任意数量的信号量许可。', '两次 park 的时间还受调度和虚假返回影响，不能用一个固定毫秒阈值断定许可数量。'],
  },
  {
    id: 'count-down-latch', group: 'concurrency', title: 'CountDownLatch 倒计时闸门',
    summary: '两名工作线程分别写入 19 和 23。跟随计数 2→1→0，看看主线程何时可以读取并汇总结果。',
    reference: { path: 'java/util/concurrent/CountDownLatch.java', symbol: 'countDown() · await()', line: 289 },
    source: `import java.util.concurrent.CountDownLatch; // 一次性的倒计时协调工具
class Demo { // 两个任务完成后汇总数据
    public static void main(String[] args) throws Exception { // 主线程等待两份结果
        var done = new CountDownLatch(2); // 初始需要收到两个完成信号
        int[] pieces = new int[2]; // 每个工作线程负责不同位置
        Thread a = new Thread(() -> { // 第一名工作线程
            try { pieces[0] = 19; } // 发布数据要早于完成信号
            finally { done.countDown(); } // 即使任务失败也结束这次等待
        }); // 第一名工作线程定义结束
        Thread b = new Thread(() -> { // 第二名工作线程
            try { pieces[1] = 23; } // 独立写入另一个位置
            finally { done.countDown(); } // 最后一个信号使计数变为 0
        }); // 第二名工作线程定义结束
        a.start(); b.start(); // 两个任务的执行先后可以互换
        done.await(); // 等待计数归零
        System.out.println(pieces[0] + pieces[1]); // 成功返回后读到两份数据，输出 42
        done.countDown(); System.out.println(done.getCount()); // 额外一次不会让计数变成负数
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(4, '建立需要两个信号的闸门', { count: 2 }),
      step(8, 'A 先写入 19，再发出完成信号', { count: 1, a: 19 }, '片段-A', { 主线程: 'WAITING', '片段-A': 'RUNNABLE', '片段-B': 'RUNNABLE' }),
      step(12, 'B 写入 23 后计数归零', { count: 0, a: 19, b: 23 }, '片段-B'),
      step(16, '主线程通过闸门，得到 42', { count: 0, sum: 42 }),
      step(17, '多一次 countDown 不会复位或减成负数', { count: 0, sum: 42 }),
    ],
    conclusion: 'CountDownLatch 表达的是还需要多少个信号。工作线程在 countDown 前的写入对成功通过对应 await 的线程可见。计数一旦到零，后续 await 就能直接通过。',
    questions: [
      ['为什么不把 countDown 写在任务最前面？', '过早减计数可能让等待方在数据写入之前通过闸门。数据发布需要发生在 countDown 之前。'],
      ['闸门开了意味着所有任务都成功了吗？', '只能说明已经收到规定数量的信号。若在 finally 中减计数，还需要额外收集异常与成功标志。'],
    ],
    pitfalls: ['初始值是信号数，允许同一线程多次 countDown，因此不能据此判断有多少线程退出。', '它不能原地重置。多轮相互等待可考虑 CyclicBarrier 或 Phaser。'],
  },
  {
    id: 'cyclic-barrier', group: 'concurrency', title: 'CyclicBarrier 循环屏障',
    summary: '两名参与者连续进行两轮协作。查看屏障动作由谁执行、await 返回的索引，以及下一轮为什么不需要手动重置。',
    reference: { path: 'java/util/concurrent/CyclicBarrier.java', symbol: 'dowait(boolean, long)', line: 201 },
    source: `import java.util.concurrent.*; import java.util.concurrent.atomic.AtomicInteger; // 可复用屏障与阶段计数器
class Demo { // 两名参与者相互等待
    public static void main(String[] args) throws Exception { // 主线程只负责安排和汇总
        var phase = new AtomicInteger(); // 记录屏障成功打开的次数
        var barrier = new CyclicBarrier(2, () -> { // 每轮需要两个参与者
            System.out.println("阶段 " + phase.incrementAndGet()); // 最后到达的一方执行屏障动作
        }); // 屏障动作完成后放行本轮
        Runnable work = () -> { // 两个线程运行一样的协议
            for (int round = 1; round <= 2; round++) { // 使用同一个屏障协调两轮
                System.out.println("到达 " + round); // 记录本轮到达
                try { System.out.println("索引 " + barrier.await(2, TimeUnit.SECONDS)); } // 返回索引 0 表示最后到达
                catch (Exception e) { throw new IllegalStateException(e); } // 超时或屏障损坏时停止当前任务
            } // 本轮放行后可以再次到达
        }; // 参与者协议结束
        Thread a = new Thread(work), b = new Thread(work); // 两个独立的线程
        a.start(); b.start(); a.join(); b.join(); // 启动并等待两轮结束
        System.out.println(phase.get()); // 正常情况下输出 2
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(5, '两名参与者，初始尚未开闸', { phase: 0, parties: 2 }),
      step(10, '第一轮 A 先到达', { round: 1, waiting: 1 }, '参与者-A', { '参与者-A': 'TIMED_WAITING', '参与者-B': 'RUNNABLE' }),
      step(6, 'B 最后到达，执行屏障动作', { phase: 1 }, '参与者-B'),
      step(11, 'B 返回索引 0，A 返回索引 1', { round: 1, phase: 1, index: 0 }, '参与者-B'),
      step(10, '下一轮 B 可以先到达', { round: 2, waiting: 1 }, '参与者-B', { '参与者-A': 'RUNNABLE', '参与者-B': 'TIMED_WAITING' }),
      step(6, '这轮由 A 执行屏障动作', { phase: 2 }, '参与者-A'),
      step(17, '两轮完成，屏障仍可继续使用', { phase: 2, broken: false }),
    ],
    conclusion: '最后到达的参与者执行屏障动作，成功后这一代参与者获准继续，下一代自动开始。索引表示到达顺序，放行后的打印顺序由调度决定。',
    questions: [
      ['最后到达者拿到什么索引？', '返回 0。第一名到达者拿到 parties 减一，之后依次递减。这个索引每轮重新计算。'],
      ['一个等待者超时会怎样？', '尚未正常通过的本轮可能进入 broken 状态。超时者收到 TimeoutException，其他受影响的等待者通常收到 BrokenBarrierException。需要共同设计恢复流程。'],
    ],
    pitfalls: ['线程池可用线程少于屏障参与者时，正在等待的任务可能占满线程，让剩余任务一直无法到达。', '正常通过一轮后无需 reset。主动 reset 可能使仍在等待的参与者收到异常。'],
  },
  {
    id: 'semaphore', group: 'concurrency', title: 'Semaphore 并发许可',
    summary: '两份许可对应两个并发访问名额。主线程和 A 先取得许可，检查等待中的 B 在什么时候能够进入。',
    reference: { path: 'java/util/concurrent/Semaphore.java', symbol: 'acquire() · release()', line: 317 },
    source: `import java.util.concurrent.*; // 引入信号量与控制时序的闸门
class Demo { // 最多允许两个正在访问资源的参与者
    public static void main(String[] args) throws Exception { // 主线程也占用一个名额
        Semaphore gate = new Semaphore(2, true); // 两份许可，使用公平获取策略
        var holding = new CountDownLatch(1); var finish = new CountDownLatch(1); // 让 A 持有许可直到 B 完成
        Thread a = new Thread(() -> { // 第一个访问者
            try { gate.acquire(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 获取成功才进入
            try { holding.countDown(); // 通知主线程，第二个名额已占用
                finish.await(); // 保持占用直到收到结束信号
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 等待被中断也要归还许可
            finally { gate.release(); } }); // 返回 A 占用的一份
        Thread b = new Thread(() -> { // 排队等待的访问者
            gate.acquireUninterruptibly(); try { System.out.println("B 进入"); } // 等待资源可用
            finally { gate.release(); } }); // B 用完立即归还
        gate.acquire(); // 主线程先占用一份
        try { a.start(); holding.await(); b.start(); // 两份许可都用完之后再让 B 竞争
            long end = System.nanoTime() + 1_000_000_000L; while (!gate.hasQueuedThreads() && System.nanoTime() < end) Thread.sleep(1); // 有界地观察排队
        } finally { gate.release(); } // 主线程释放，B 有机会成功
        b.join(); finish.countDown(); a.join(); // 等 B 结束，再允许 A 返回
        System.out.println(gate.availablePermits()); // 所有许可已归还，输出 2
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(4, '初始有两份可用许可', { available: 2 }),
      step(15, '主线程取得一份', { available: 1 }),
      step(9, 'A 占用最后一份', { available: 0 }, '访问者-A'),
      step(17, 'B 请求许可，进入队列', { available: 0, queued: 1 }, '主线程', { 主线程: 'RUNNABLE', '访问者-A': 'WAITING', '访问者-B': 'WAITING' }),
      step(13, '主线程归还后 B 收到许可', { available: 0, queued: 0 }, '访问者-B'),
      step(20, 'B 和 A 都归还许可', { available: 2, queued: 0 }),
    ],
    conclusion: 'Semaphore 控制同一时刻可以有多少请求进入。成功 acquire 后要明确安排 release，失败或中断时不能无条件归还。只有遵守这个协议，并发上限才会保持不变。',
    questions: [
      ['一个许可的 Semaphore 与 ReentrantLock 相同吗？', 'Semaphore 没有线程所有权约束，也不提供相同的重入逻辑。许可可以由另一个线程释放，适合表达资源数量或信号。'],
      ['availablePermits 大于 0 后直接使用资源安全吗？', '这个值是瞬时快照，其他线程可能先取走许可。应调用 acquire 或 tryAcquire，依据实际获取结果决定是否进入。'],
    ],
    pitfalls: ['多调用一次 release 可能使许可数超过初始值。', '公平信号量的无参 tryAcquire 仍可能插队，不能把公平参数当成所有方法的全局顺序承诺。'],
  },
  {
    id: 'thread-local', group: 'concurrency', title: 'ThreadLocal 与线程复用',
    summary: '在线程池的同一条工作线程上连续运行三个请求。第二个请求为什么读到了第一个同学的信息？对照 remove 之后的第三次读取。',
    reference: { path: 'java/lang/ThreadLocal.java', symbol: 'remove() · ThreadLocalMap', line: 282 },
    source: `import java.util.concurrent.*; // 使用单线程执行器保证正常任务复用同一线程
class Demo { // 故意留下一个上下文，再演示修复方法
    public static void main(String[] args) throws Exception { // 主线程按顺序提交请求
        ThreadLocal<String> user = new ThreadLocal<>(); // 每条工作线程有自己的值
        try (var single = Executors.newSingleThreadExecutor()) { // JDK 21 可在退出时关闭执行器
            single.submit(() -> { // 请求一
                user.set("林同学"); // 故意遗漏 remove，模拟有缺陷的代码
            }).get(); // 确认任务执行完毕
            single.submit(() -> { // 请求二复用同一工作线程
                try { System.out.println(user.get()); // 会读到上一次的林同学
                    user.set("周同学"); // 当前请求写入自己的上下文
                } finally { user.remove(); } // 无论成功或异常都清除本线程条目
            }).get(); // 等待清理完成
            single.submit(() -> { // 请求三
                try { System.out.println(user.get()); } finally { user.remove(); } // 无初始值的 ThreadLocal 返回 null
            }).get(); // 等待最后一个任务完成
        } // 执行器关闭，工作线程退出
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(5, '固定一个工作线程来处理多个请求', { workers: 1 }),
      step(7, '请求一保存值，却未清理', { request: 1, value: '林同学' }, '任务线程-1'),
      step(10, '请求二在同一工作线程上读到了旧值', { request: 2, value: '林同学' }, '任务线程-1'),
      step(11, '请求二覆盖工作线程中的值', { request: 2, value: '周同学' }, '任务线程-1'),
      step(12, 'finally 清理该工作线程的条目', { request: 2, removed: true }, '任务线程-1'),
      step(15, '请求三读取默认值 null', { request: 3, value: 'null' }, '任务线程-1'),
    ],
    conclusion: 'ThreadLocal 的存储跟随线程。线程池会复用线程，一项任务结束并不会自动清空上一项任务留下的条目。明确请求边界，在提交任务的实际工作线程里使用 try/finally 清理上下文。',
    questions: [
      ['ThreadLocalMap 使用弱引用，为什么仍可能保留值？', '条目对键采用弱引用，但值通常仍被条目强引用。长寿命线程上的失效条目要等后续清理或线程结束，不能依赖 GC 立刻回收值。'],
      ['可以在主线程调用 remove 清理工作线程吗？', 'remove 只移除调用线程自己的条目。清理逻辑应放在工作线程执行的任务内部，或受控的执行器包装器中。'],
      ['本例证明发生了堆泄漏吗？', '它直接证明的是跨请求残留。要诊断内存泄漏，还需要观察对象保留路径、生命周期和长期增长。'],
    ],
    pitfalls: ['同一线程上的多个请求不会天然得到独立的 ThreadLocal 范围。', '多个线程即使各有一个条目，若值指向同一个可变对象，该对象仍然可能被并发修改。'],
  },
  {
    id: 'completable-future', group: 'concurrency', title: 'CompletableFuture 异步编排',
    summary: '把两条分支合并成 50，然后故意让下游阶段抛出异常。查看恢复值、上游结果与实际执行线程。',
    reference: { path: 'java/util/concurrent/CompletableFuture.java', symbol: 'thenCombine · exceptionally', line: 2239 },
    source: `import java.util.concurrent.*; // 引入异步阶段与自定义执行器
class Demo { // 编排两条异步分支并处理下游失败
    public static void main(String[] args) throws Exception { // 主线程等待最终结果
        try (var pool = Executors.newFixedThreadPool(2)) { // 明确限制并行工作线程数
            CompletableFuture<Integer> left = CompletableFuture // 左分支分两步完成
                .supplyAsync(() -> 7, pool) // 先在指定执行器中取得 7
                .thenApplyAsync(value -> value * 6, pool); // 等左侧结果就绪，再计算 42
            var right = CompletableFuture.supplyAsync(() -> 8, pool); // 独立的右分支返回 8
            var sum = left.thenCombine(right, Integer::sum); // 两个结果都就绪后求和，得到 50
            var broken = sum.<Integer>thenApply(value -> { // 构造一个下游失败阶段
                throw new IllegalArgumentException("演示异常"); // 该阶段异常完成
            }); // 上游 sum 仍保留正常结果
            int fallback = broken.exceptionally(error -> -1).get(2, TimeUnit.SECONDS); // 异常分支转成有意选择的备用值
            System.out.println(sum.get() + " / " + fallback); // 输出 50 与 -1
        } // 关闭执行器
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(4, '创建两条工作线程的执行器', { workers: 2 }),
      step(6, '左分支先得到 7', { value: 7 }, '任务线程-1'),
      step(8, '右分支独立得到 8', { value: 8 }, '任务线程-2'),
      step(7, '左分支继续计算 7 × 6', { value: 7, product: 42 }, '任务线程-1'),
      step(9, '两个结果都就绪，合并为 50', { a: 42, b: 8, sum: 50 }, '任务线程-1'),
      step(11, '下游阶段抛出异常', { sum: 50, exceptional: true }, '任务线程-1'),
      step(13, '恢复阶段提供备用值 -1', { sum: 50, fallback: -1 }),
    ],
    conclusion: '依赖关系决定阶段何时有资格执行，不保证所有阶段都使用新线程。非 Async 方法可以由完成前一阶段的线程或注册回调的线程执行。异常恢复产生新的阶段，不会重写已完成的上游结果。',
    questions: [
      ['thenApply、thenCompose 和 thenCombine 怎样选择？', '单个输入转换成普通结果用 thenApply。若转换本身返回下一异步阶段，用 thenCompose 展平。合并两个已知分支用 thenCombine。'],
      ['get 和 join 对异常的处理有什么差别？', 'get 常以受检的 ExecutionException 包装任务失败，并响应等待中的中断。join 常以未检查的 CompletionException 报告失败。取消还需单独考虑。'],
      ['get 超时会自动停止后台计算吗？', '超时主要结束这次等待。若工作必须停止，需要为任务设计明确的超时、资源关闭与协作式取消协议。'],
    ],
    pitfalls: ['使用默认异步执行器时，不能假定它就是业务线程池。本例显式传入线程池。', '在有限线程池内部同步等待同一个池里尚未运行的任务，可能让所有工作线程都陷入等待。'],
  },
]
