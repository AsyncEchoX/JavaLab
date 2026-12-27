import type { Lesson } from '../types'
import { step } from './concurrencyModels'

export const progressLessons: Lesson[] = [
  {
    id: 'deadlock', group: 'concurrency', title: '死锁检测与恢复',
    summary: '两个线程各持有一把锁，再申请对方的锁。先用 ThreadMXBean 证实等待环，然后中断其中一个可中断的获取操作，观察释放过程。',
    reference: {
      path: 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.management/share/classes/java/lang/management/ThreadMXBean.java#L668',
      symbol: 'ThreadMXBean.findDeadlockedThreads()',
    },
    resource: '仅在受限子 JVM 运行。两个平台线程通过 lockInterruptibly 制造真实等待环，检测后主动中断 A。若未能清理，父进程会在超时后终止整个子 JVM。',
    source: `import java.lang.management.*; import java.util.concurrent.*; import java.util.concurrent.locks.*; // 线程诊断、闸门与锁
class Demo { // 可中断锁让真实等待环能够被实验控制器解除
    public static void main(String[] args) throws Exception { // 主线程负责诊断与收尾
        var bean = ManagementFactory.getThreadMXBean(); // 获取平台线程管理接口
        var left = new ReentrantLock(); var right = new ReentrantLock(); // 两把互斥锁
        var both = new CountDownLatch(2); // 等到双方各持一把锁再继续
        class Pair { Thread make(String name, ReentrantLock first, ReentrantLock second) { // 按参数指定获取顺序
            return Thread.ofPlatform().daemon().name(name).unstarted(() -> { // 独立平台线程，可被 ThreadMXBean 观察
                first.lock(); // 各自持有第一把锁
                try { both.countDown(); both.await(); // 等到两把锁分别被占用
                    second.lockInterruptibly(); // 申请对方持有的锁，允许控制器取消
                    try { System.out.println(name + " 已获得两把锁"); } finally { second.unlock(); } // 只有取得第二把才释放它
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 中断使申请终止
                finally { first.unlock(); } // 即使被中断也归还第一把
            }); } } // 结束线程工厂定义
        var pair = new Pair(); Thread a = pair.make("A", left, right), b = pair.make("B", right, left); // 相反的顺序
        a.start(); b.start(); long end = System.nanoTime() + 2_000_000_000L; // 启动并限制诊断时间
        try { while (!(left.hasQueuedThread(b) && right.hasQueuedThread(a)) && System.nanoTime() < end) Thread.sleep(1); // 等待两条边出现
            System.out.println(java.util.Arrays.toString(bean.findDeadlockedThreads())); // 查看 JVM 实际检测到的线程编号
        } finally { a.interrupt(); } // 取消 A 的第二次获取，使第一把锁能够被释放
        a.join(1000); b.join(1000); System.out.println(left.isLocked() || right.isLocked()); // 限时检查两把锁是否已释放
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(5, '两把锁均空闲，控制器将按相反顺序启动 A 与 B', { cycle: false }, '主线程', { 主线程: 'RUNNABLE', A: 'NEW', B: 'NEW' }),
      step(9, 'A 持有左锁', { left: 'A', right: '空闲' }, 'A', { A: 'RUNNABLE', B: 'RUNNABLE' }),
      step(9, 'B 持有右锁', { left: 'A', right: 'B' }, 'B', { A: 'WAITING', B: 'RUNNABLE' }),
      step(11, 'A 请求右锁，B 请求左锁', { 'A 等待': 'B', 'B 等待': 'A' }, 'A', { A: 'WAITING', B: 'WAITING' }),
      step(19, '两个等待边形成闭环', { cycle: true, 'A 等待': 'B', 'B 等待': 'A' }, '主线程', { 主线程: 'RUNNABLE', A: 'WAITING', B: 'WAITING' }),
      step(13, 'A 收到中断，申请失败并进入 finally', { cycle: false, interrupted: true }, 'A', { A: 'RUNNABLE', B: 'WAITING' }),
      step(12, '左锁释放，B 得以继续', { left: 'B', right: 'B' }, 'B', { A: 'TERMINATED', B: 'RUNNABLE' }),
      step(21, '两把锁都已释放', { cycle: false, leftLocked: false, rightLocked: false }, '主线程', { 主线程: 'RUNNABLE', A: 'TERMINATED', B: 'TERMINATED' }),
    ],
    conclusion: '互相等待的闭环使两名工作线程都无法自行前进。实测同时检查 ThreadMXBean 返回的线程编号和锁拥有者关系。恢复依赖可中断的获取以及 finally 释放，普通的 synchronized 进入等待不具备相同的取消方式。',
    questions: [
      ['只看到两个 WAITING 就能判断死锁吗？', '等待闸门、条件或任务也可能进入 WAITING。需要查看等待的资源、拥有者及其依赖关系，或者让支持该同步器类型的诊断接口验证闭环。'],
      ['怎样在设计阶段避免这个例子？', '为资源建立一致的全局顺序，所有路径按同一顺序获取。也可以在合适场景使用限时申请，失败时释放已有资源并采用退避策略。'],
      ['findMonitorDeadlockedThreads 可以检测本例吗？', '它针对对象监视器。本例使用 ReentrantLock，需使用支持可拥有同步器的 findDeadlockedThreads。JDK 21 的 ThreadMXBean 也不覆盖虚拟线程。'],
    ],
    pitfalls: ['中断会请求取消可中断等待，无法自动把线程已经持有的锁全部释放。', '不要用 Thread.stop 强制结束持锁线程，业务对象可能停在不一致状态。'],
  },
  {
    id: 'livelock', group: 'concurrency', title: '活锁与对称退让',
    summary: '两名行人相遇后都礼貌地同时换边。观察位置一直变化却无法通过的五轮，再让一方保持原位，验证打破对称为何有效。',
    reference: { path: 'java/util/concurrent/CyclicBarrier.java', symbol: 'CyclicBarrier.dowait · 用于控制演示轮次', line: 201 },
    resource: '两个真实线程执行有界让路协议。屏障刻意安排相同的调度轮次，最多 6 轮。该例展示业务活锁的机制，未声称 JVM 自动检测到活锁。',
    source: `import java.util.concurrent.*; import java.util.concurrent.atomic.*; // 屏障与跨线程的进度标志
class Demo { // 把一条路抽象为两个可选位置
    public static void main(String[] args) throws Exception { // 主线程负责启动两名参与者
        int[] lane = {0, 0}; // A、B 起初都想走第 0 侧
        var rounds = new AtomicInteger(); var passed = new AtomicBoolean(); // 分开统计动作次数与业务进展
        var step = new CyclicBarrier(2, () -> { // 等双方都改完位置再判断
            rounds.incrementAndGet(); // 同步完成了一轮动作
            passed.set(lane[0] != lane[1]); // 只有位于不同侧才算能够通过
            System.out.println(lane[0] + " / " + lane[1]); // 相同表示仍在互相挡路
        }); // 屏障动作结束
        class Walker { Runnable make(int id) { return () -> { // 每个执行者只修改自己的位置
            for (int r = 1; r <= 6 && !passed.get(); r++) { // 限制退让轮次，避免无限循环
                if (r < 6 || id == 0) lane[id] = 1 - lane[id]; // 前五轮同时换边，第六轮只让 A 换
                try { step.await(2, TimeUnit.SECONDS); } catch (Exception e) { throw new IllegalStateException(e); } // 等双方到齐再检查
            } // 到达不同位置后退出
        }; } } // 行人协议定义结束
        var maker = new Walker(); Thread a = new Thread(maker.make(0)), b = new Thread(maker.make(1)); // 两个真实线程
        a.start(); b.start(); a.join(); b.join(); // 启动并等一方打破对称
        System.out.println(rounds.get() + " / " + passed.get()); // 输出 6 和 true
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(4, '双方都在第 0 侧，尚未通过', { round: 0, A: 0, B: 0, progress: false }),
      ...[1, 2, 3, 4, 5].map(round => step(8, '第 ' + round + ' 轮，双方同时换到另一侧，仍然相遇',
        { round, A: round % 2, B: round % 2, progress: false }, round % 2 ? 'A' : 'B', { A: 'RUNNABLE', B: 'RUNNABLE' })),
      step(13, '第六轮 B 保持原位，A 单独换边', { round: 6, A: 0, B: 1, progress: true }, 'A', { A: 'RUNNABLE', B: 'RUNNABLE' }),
      step(19, '两位参与者都能结束任务', { round: 6, progress: true }, '主线程', { 主线程: 'RUNNABLE', A: 'TERMINATED', B: 'TERMINATED' }),
    ],
    conclusion: '活锁的线索是参与者不断响应彼此并改变状态，但业务没有完成。这里用屏障固定前五轮的对称行为，第六轮按身份改变策略，让两人分开。屏障承担同步作用，活锁来自让路规则。',
    questions: [
      ['活锁与死锁最直观的差别是什么？', '死锁中存在相互依赖、无法推进的等待。活锁中参与者还在采取行动，却反复抵消对方的行动。两者都要结合业务完成量调查。'],
      ['实际系统里如何减少同步重试导致的活锁？', '可以设置明确的仲裁顺序、退避加随机抖动、重试上限或集中调度。哪种方案适合取决于失败成本和正确性要求。'],
    ],
    pitfalls: ['看到持续有日志不代表请求成功完成。应同时看成功数与等待时间。', '高 CPU 可能来自计算、重试等多种原因，单独看占用率无法证明活锁。'],
  },
  {
    id: 'starvation', group: 'concurrency', title: '线程饥饿与资源独占',
    summary: '让一项长工作持续占有锁。短任务连续五次限时申请，看看失败次数和真正进入临界区的时刻。',
    reference: { path: 'java/util/concurrent/locks/ReentrantLock.java', symbol: 'tryLock(long, TimeUnit)', line: 477 },
    resource: '一个工作线程加一个主线程，五次限时申请各 25 ms。刻意固定资源被长期占用的场景，只能观察有限等待，无法证明永久饥饿。',
    source: `import java.util.concurrent.*; import java.util.concurrent.locks.ReentrantLock; // 限时申请与闸门
class Demo { // 让短任务在长临界区外等待
    public static void main(String[] args) throws Exception { // 主线程模拟持锁时间较长的任务
        var lock = new ReentrantLock(); // 一个共享资源
        var tried = new CountDownLatch(1); // 让主线程在五次尝试后再释放
        Thread shortJob = new Thread(() -> { // 短任务希望进入临界区
            try { for (int i = 1; i <= 5; i++) { // 明确限制重试次数
                if (lock.tryLock(25, TimeUnit.MILLISECONDS)) lock.unlock(); // 成功才配对释放
                else System.out.println("超时 " + i); // 超时返回 false，没有取得资源
            } } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 处理取消
            finally { tried.countDown(); } // 避免主线程因为异常分支一直持锁
            lock.lock(); // 最后改为等待真正可用的资源
            try { System.out.println("进入临界区"); } finally { lock.unlock(); } // 成功后尽快归还
        }, "短任务"); // 短任务定义结束
        long begin = System.nanoTime(); // 从持锁之前开始计时
        lock.lock(); // 主线程先独占资源
        try { shortJob.start(); tried.await(1, TimeUnit.SECONDS); } // 保持持有直到五次尝试结束或时限到达
        finally { lock.unlock(); } // 退出长临界区
        shortJob.join(); // 等到短任务也已通过
        System.out.println(System.nanoTime() - begin); // 观察整个协议耗时
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(16, '主线程占用唯一资源', { held: true, timeouts: 0 }),
      ...[1, 2, 3, 4, 5].map(attempts => step(9, '第 ' + attempts + ' 次申请超时，资源依然不可用',
        { attempts, timeouts: attempts, acquired: false }, '短任务', { 主线程: 'WAITING', 短任务: 'RUNNABLE' })),
      step(18, '主线程结束长临界区并释放资源', { held: false, timeouts: 5 }, '主线程', { 主线程: 'RUNNABLE', 短任务: 'WAITING' }),
      step(13, '短任务终于取得资源', { acquired: true, timeouts: 5 }, '短任务', { 主线程: 'WAITING', 短任务: 'RUNNABLE' }),
    ],
    conclusion: '资源长期被占用时，某项任务可以反复无法进入，即使整个系统仍在工作。这里展示的是一个有限的饥饿窗口，释放后任务恢复。诊断时要同时比较不同任务的等待时间、超时比例和进入次数。',
    questions: [
      ['把锁改成公平锁可以解决这里的现象吗？', '公平策略可以减少后来者插队，但不能强制当前持有者立刻交出锁。这里应先缩短临界区，把不依赖共享状态的慢操作移到外面。'],
      ['如何区分饥饿与整体过载？', '按任务类别、优先级与线程分组看完成量和尾延迟。如果某一组持续被忽略而其他组仍在完成，应检查资源分配和排队规则。'],
    ],
    pitfalls: ['五次超时不能证明该线程永远无法获得资源。', '一次限时获取失败后不能调用 unlock，本次并没有持有锁。'],
  },
  {
    id: 'producer-consumer', group: 'concurrency', title: '生产者与消费者',
    summary: '把三件物品放进容量为二的队列。先暂缓消费者，观察第三次 put 如何等待。再开始消费，核对最终取出顺序。',
    reference: { path: 'java/util/concurrent/ArrayBlockingQueue.java', symbol: 'put(E) · take()', line: 364 },
    source: `import java.util.concurrent.*; import java.util.ArrayList; // 引入有界阻塞队列和结果列表
class Demo { // 单生产者、单消费者
    public static void main(String[] args) throws Exception { // 主线程只控制启动时机
        var queue = new ArrayBlockingQueue<Integer>(2); // 最多容纳两个等待消费的元素
        var filled = new CountDownLatch(1); var received = new ArrayList<Integer>(); // 满队列提示与接收结果
        Thread producer = new Thread(() -> { // 生产三个元素
            try { for (int i = 1; i <= 3; i++) { if (i == 3) filled.countDown(); // 前两个元素已经放好
                queue.put(i); // 没有空间时等待，直到消费者取走一个元素
            } } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 响应取消
        }, "生产者"); // 生产者定义结束
        Thread consumer = new Thread(() -> { // 消费恰好三个元素
            try { for (int i = 0; i < 3; i++) // 数量在本例中已知
                received.add(queue.take()); // 空队列时等待，取出后保存结果
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 响应取消
        }, "消费者"); // 消费者定义结束
        producer.start(); filled.await(); System.out.println(queue.size()); // 此时容量已满
        consumer.start(); // 消费释放空间，第三次 put 能继续
        producer.join(); consumer.join(); // 确认两方都已结束
        System.out.println(received); // 按 FIFO 取出 1、2、3
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(4, '空队列，两个等待位置', { capacity: 2, size: 0, queue: '[]' }),
      step(8, '生产者放入 1', { capacity: 2, size: 1, queue: '[1]' }, '生产者'),
      step(8, '放入 2 后达到容量上限', { capacity: 2, size: 2, queue: '[1, 2]' }, '生产者'),
      step(16, '第三次 put 等待空间', { capacity: 2, size: 2, queue: '[1, 2]' }, '生产者', { 生产者: 'WAITING', 消费者: 'NEW' }),
      step(13, '消费者先取走 1，释放一个位置', { capacity: 2, size: 1, queue: '[2]' }, '消费者', { 生产者: 'WAITING', 消费者: 'RUNNABLE' }),
      step(8, '生产者重新竞争，放入 3', { capacity: 2, size: 2, queue: '[2, 3]' }, '生产者'),
      step(19, '消费者取完剩余两个元素', { capacity: 2, size: 0, received: '[1, 2, 3]' }, '主线程', { 主线程: 'RUNNABLE', 生产者: 'TERMINATED', 消费者: 'TERMINATED' }),
    ],
    conclusion: '有界队列通过等待空间把消费速度的限制传递给生产者。put 和 take 自己完成必要的同步。并发采样可能发生在另一个操作之后，确认 FIFO 可以查看最终接收列表。',
    questions: [
      ['put、offer 和 add 在队满时有什么区别？', 'put 可以等待空间并响应中断，offer(e) 立即返回 false，add 会抛出 IllegalStateException。另有带超时的 offer。'],
      ['为什么生产者显示 WAITING 而非 BLOCKED？', 'ArrayBlockingQueue 使用显式锁和 notFull 条件等待可用空间。Java 的 BLOCKED 专指等待进入对象监视器。'],
      ['生产总量未知时怎样让消费者退出？', '需约定结束协议，例如在所有生产者完成后发送足够的结束标记，或结合取消信号和限时 poll。队列暂时为空并不意味着未来没有数据。'],
    ],
    pitfalls: ['不要先判断 remainingCapacity 再假定下一次 put 一定不会等待，其他线程可能已经占用空间。', '增加缓冲容量可以吸收短期突发，无法解决长期生产快于消费的问题。'],
  },
]
