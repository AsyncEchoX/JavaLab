import type { Lesson } from '../types'
import { aqsStep, casStep, poolSteps, stateStep } from './concurrencyModels'

export const coreLessons: Lesson[] = [
  {
    id: 'pool', group: 'pool', title: 'ThreadPoolExecutor 线程池',
    summary: '跟随一个任务穿过提交、排队、执行与回收。先找出首个被拒绝的编号，再换用 CallerRunsPolicy，比较后续提交时刻和实际丢弃数。',
    reference: { path: 'java/util/concurrent/ThreadPoolExecutor.java', symbol: 'execute · addWorker · getTask · runWorker', line: 1339 },
    resource: '真实模式最多 4 名工作线程，CallerRunsPolicy 还会占用提交线程。执行预算会预留启动和清理时间。源码示例使用所选参数，事件中的变量保留本次运行配置。',
    source: `import java.util.concurrent.*; // 导入标准线程池、阻塞队列、拒绝异常和时间单位
class Demo { // 以突发流量为例，参数可在实验面板修改
    public static void main(String[] args) throws Exception { // 主线程负责提交并观察关闭
        BlockingQueue<Runnable> queue = new ArrayBlockingQueue<>(3); // 三个排队位置，正在运行的任务不占它
        var pool = new ThreadPoolExecutor( // 创建线程池，默认不会立即创建全部核心线程
            2, 4, 480, TimeUnit.MILLISECONDS, queue, // 核心 2，最大 4，超过保留数量的线程空闲 480 ms 后可退出
            Executors.defaultThreadFactory(), new ThreadPoolExecutor.AbortPolicy()); // 创建工作线程，饱和时抛出拒绝异常
        pool.allowCoreThreadTimeOut(false); // 关闭核心超时，空闲时通常保留最多两个已创建的线程
        boolean failFirst = false, closeEarly = false; // 对应异常和提前关闭两个实验开关
        try { // 即使提交失败，也要走到关闭逻辑
            for (int i = 1; i <= 12; i++) { // 有限地提交 12 个任务
                int id = i; try { // 为每个任务保留自己的编号，单独捕获提交失败
                    pool.execute(() -> { // 依次尝试增加核心工作线程、入队、扩容，最后触发拒绝处理
                        try { Thread.sleep(420); } // 用休眠模拟一段阻塞型工作
                        catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 响应取消
                        if (failFirst && id == 1) throw new IllegalStateException("演示异常"); // execute 中异常可结束工作线程
                        System.out.println(Thread.currentThread().getName() + " 完成 " + id); // 名字重复出现表示线程复用
                    }); // execute 返回不表示异步任务已经完成
                } catch (RejectedExecutionException e) { System.out.println("拒绝 " + id); } // AbortPolicy 在提交者上抛出异常
                if (closeEarly && i == 6) pool.shutdown(); // 提前关闭只继续处理已接收的任务
                if (i < 12) Thread.sleep(45); // 用两次提交之间的间隔控制流量
            } // 结束本轮提交
            Thread.sleep(1800); // 给任务和空闲回收留出观察窗口，实测探针使用有界等待确认任务结算
        } finally { // 工作线程的生命周期需要显式管理
            pool.shutdown(); // 拒绝后续提交，继续清空已有队列
            if (!pool.awaitTermination(3, TimeUnit.SECONDS)) pool.shutdownNow(); // 限时等待，超时则请求中断
        } // 关闭流程结束
    } // 主线程退出
} // 示例结束`,
    steps: poolSteps(),
    conclusion: '提交时先看工作线程数是否小于 corePoolSize，再看队列能否接收。入队失败时尝试扩容到 maximumPoolSize。入队成功后还会复查运行状态，池仍在运行且工作线程数为 0 时会补建一个线程取任务。完成数包含异常结束与调用者代跑，吞吐量按首个提交到最后一次任务结算计算。',
    questions: [
      ['队列已经有等待者，后来的任务为何反而先执行？', '队列满时，execute 可能把新任务作为新工作线程的 firstTask。该线程先执行它，之后才从队列取任务。FIFO 只约束在同一个队列中等待的任务。'],
      ['排队的任务越来越多，调大 maximumPoolSize 一定有用吗？', '如果队列一直能接收，扩容路径很少触发。要结合等待时间、队列容量和服务能力选参数。这里的 LinkedBlockingQueue 也显式设置了容量。'],
      ['拒绝数为什么可能大于丢弃数？', '拒绝数统计处理器被触发的次数。CallerRunsPolicy 在未关闭时让提交者代跑，DiscardOldestPolicy 会移走队首再重试新任务。'],
      ['execute 和 submit 遇到未处理异常时有何不同？', '直接交给 execute 的 Runnable 抛出运行时异常会使该工作线程异常退出。submit 常由 FutureTask 封装，异常被保存，调用 get 时以 ExecutionException 报告。'],
      ['平均等待时间从何时开始计算？', '每个已启动任务从调用 execute 前计时到任务入口，含创建和调度耗时。被丢弃的任务没有开始时刻。时间包含事件采集开销，不能当成性能基准。'],
    ],
    pitfalls: [
      'corePoolSize 是保留策略的配置值，与当前正在执行任务的线程数不同。线程没有永久的“核心”身份。',
      'SynchronousQueue 没有排队位置，即使长度始终为 0 也会饱和。它无法给 DiscardOldestPolicy 提供可丢弃的队首，本实验禁止这组配置。',
      'shutdown 会立即停止接收新任务，等待终止需要另行调用 awaitTermination。shutdownNow 通过中断请求停止，任务仍需配合。',
      '快照包含工厂刚创建及尚在退出的包装线程。异常替换时两者可能短暂重叠，实际并行工作的池内任务仍受上限约束。',
    ],
  },
  {
    id: 'thread-state', group: 'concurrency', title: '线程状态转换',
    summary: '逐帧读出同一个线程的六种 Thread.State。重点比较等待进入监视器、等待一个信号和设置等待上限时的状态。',
    reference: { path: 'java/lang/Thread.java', symbol: 'Thread.State · getState()', line: 2664 },
    source: `import java.util.concurrent.*; // 使用倒计时闸门安排可观测的停顿
class Demo { // 观察同一个线程在不同动作间的变化
    public static void main(String[] args) throws Exception { // 主线程负责控制时序
        Object gate = new Object(); var atGate = new CountDownLatch(1); // 监视器与到达信号
        var release = new CountDownLatch(1); // 第一次等待没有时间上限
        var timed = new CountDownLatch(1); // 第二次等待有时间上限
        Thread t = new Thread(() -> { // 创建但尚未启动时为 NEW
            System.out.println(Thread.currentThread().getState()); // 在 run 内观察自己的 RUNNABLE 状态
            atGate.countDown(); synchronized (gate) { // 发出到达信号，尝试进入主线程持有的监视器
                try { release.await(); } // 无时限等待，进入 WAITING，期间仍持有 gate
                catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 响应取消
            } try { timed.await(2, TimeUnit.SECONDS); } // 离开同步块后限时等待，进入 TIMED_WAITING
            catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 保留中断语义
        }, "观察对象"); // 给被观察线程命名
        System.out.println(t.getState()); // 启动前读到 NEW
        synchronized (gate) { t.start(); // 主线程先占住监视器，再启动子线程
            if (!atGate.await(1, TimeUnit.SECONDS)) { t.interrupt(); throw new AssertionError(); } // 先等打印完成，避免误判输出时的锁竞争
            waitFor(t, Thread.State.BLOCKED); } // 确认子线程争用 gate 后再释放监视器
        waitFor(t, Thread.State.WAITING); release.countDown(); // 打开第一个闸门
        waitFor(t, Thread.State.TIMED_WAITING); timed.countDown(); // 在超时前打开第二个闸门
        t.join(); System.out.println(t.getState()); // 正常返回后观察 TERMINATED
    } // 控制流程结束
    static void waitFor(Thread t, Thread.State target) throws InterruptedException { // 只在教学中轮询状态
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(1); // 限制观察时间
        while (t.getState() != target && System.nanoTime() < end) Thread.sleep(1); // 间隔采样
        if (t.getState() != target) { t.interrupt(); throw new AssertionError(target); } // 观察不到就退出
        System.out.println(target); // 输出已确认的状态
    } // 观察方法结束
} // 示例结束`,
    steps: [
      stateStep(0, 7, '构造完成，尚未调用 start'),
      stateStep(1, 8, '开始执行 run，线程处于 RUNNABLE'),
      stateStep(2, 9, '尝试进入主线程持有的监视器'),
      stateStep(3, 10, '取得监视器后等待闸门，期间不会自动释放 gate'),
      stateStep(4, 12, '第一个闸门已打开，第二个等待设置了时限'),
      stateStep(5, 21, '主线程打开第二个闸门，线程运行结束'),
    ],
    conclusion: 'BLOCKED 专指等待进入或重新进入监视器。AQS 等工具常借助 park，表现为 WAITING 或 TIMED_WAITING。这里是六次抽样，中间还可能经过短暂的 RUNNABLE，状态图不代表唯一合法路径。',
    questions: [
      ['RUNNABLE 就在使用 CPU 吗？', '可能正在运行，也可能已就绪、等待操作系统分配 CPU。仅凭一次线程快照无法计算 CPU 占用。'],
      ['为什么等待 CountDownLatch 时还能持有 gate？', 'await 用闸门自己的同步机制等待，不会释放外部监视器。调用 gate.wait() 才会释放 gate，返回前还要重新取得它。'],
      ['能用 getState 判断业务数据已经准备好吗？', '不能。它是瞬时监控信息。正式协调应使用闸门、锁、join 或明确的发布协议。'],
    ],
    pitfalls: ['TIMED_WAITING 可能提前被唤醒。时间上限不保证精确恢复时刻。', '并非每个线程都要经过六种状态，已经终止的线程也无法再次 start。'],
  },
  {
    id: 'cas', group: 'concurrency', title: 'CAS 比较与交换',
    summary: '让 A、B 同时持有旧值 0。观察 B 第一次提交为什么失败，以及重新读取后目标值为何从 1 变成 2。',
    reference: { path: 'java/util/concurrent/atomic/AtomicInteger.java', symbol: 'compareAndSet(int, int)', line: 135 },
    source: `import java.util.concurrent.CountDownLatch; import java.util.concurrent.atomic.AtomicInteger; // 引入闸门与原子整数
class Demo { // 用三个闸门指定一种可重复的竞争顺序
    public static void main(String[] args) throws Exception { // 主线程稍后收集结果
        var value = new AtomicInteger(0); // 共享值从 0 开始
        var aRead = new CountDownLatch(1); var bRead = new CountDownLatch(1); // 控制两次读取
        var aDone = new CountDownLatch(1); // 确保 A 先执行 CAS
        Thread a = new Thread(() -> { // A 和 B 都想加一
            int old = value.get(); // A 把 0 保存到局部变量
            aRead.countDown(); await(bRead); // 让 B 也把旧值读完
            System.out.println(value.compareAndSet(old, old + 1)); // 比较 0 匹配，原子地改为 1
            aDone.countDown(); // 允许 B 使用旧快照尝试提交
        }, "A"); // 第一个竞争者
        Thread b = new Thread(() -> { // 第二个竞争者
            await(aRead); // 确保 A 已读取
            int old = value.get(); // B 仍然读到 0
            bRead.countDown(); await(aDone); // 等到 A 成功提交
            boolean ok = value.compareAndSet(old, old + 1); System.out.println(ok); // 期望 0，实际为 1，输出 false
            if (!ok) { // 在这个受控时序里只需重试一次
                int fresh = value.get(); // 读取 1，随之重新计算下一步
                System.out.println(value.compareAndSet(fresh, fresh + 1)); // 期望 1，写入 2
            } // 其他场景需考虑重试次数和退出策略
        }, "B"); // 完成 B 的任务定义
        a.start(); b.start(); a.join(); b.join(); // 启动并等待两者终止
        System.out.println(value.get()); // 输出最终值 2
    } // 主流程结束
    static void await(CountDownLatch latch) { // 把受检异常转换成实验失败
        try { latch.await(); } catch (InterruptedException e) { throw new IllegalStateException(e); } // 等待另一线程到达
    } // 辅助方法结束
} // 示例结束`,
    steps: [
      casStep(4, '共享值初始化为 0', '主线程', 0, []),
      casStep(8, 'A 读取 0，计算目标值 1', 'A', 0, ['pending']),
      casStep(15, 'B 也读取 0，目标同样为 1', 'B', 0, ['pending', 'pending']),
      casStep(10, 'A 的比较匹配，原子更新成功', 'A', 1, ['success', 'pending']),
      casStep(17, 'B 期望 0，实际为 1，比较失败且没有写入', 'B', 1, ['success', 'failure']),
      casStep(19, 'B 重读共享值，目标从 1 重算为 2', 'B', 1, ['success', 'failure', 'pending']),
      casStep(20, 'B 的第二次比较匹配，A、B 的增量都得到保留', 'B', 2, ['success', 'failure', 'success']),
    ],
    conclusion: '一次 compareAndSet 把比较和条件写入合成不可分割的一步。B 的第一次尝试失败时不会写回，也不会自动重试。实测时三个闸门控制读取和提交的顺序，比较结果来自 AtomicInteger。模拟模式逐步推演这一时序。',
    questions: [
      ['get 再 set 为什么不能代替 CAS？', '两个调用之间可以插入其他线程的写入。CAS 将快照作为期望值，只有提交时仍匹配才修改共享值。'],
      ['比较失败说明其他线程一定改过值吗？', '这里使用强 compareAndSet，失败说明比较瞬间不匹配。某些 weakCompareAndSet 变体还允许无竞争时失败，应按具体方法契约处理。'],
      ['CAS 一定比锁快吗？', '竞争很高时反复读取、重算和缓存一致性通信可能很昂贵。单个线程也可能连续失败，需要结合工作负载评估。'],
    ],
    pitfalls: ['把变量声明为 volatile 无法让读取、加一和写回合成一个原子操作。', '一次成功只验证比较时刻的值。若中途发生 A→B→A，单独比较值可能看不出变化。'],
  },
  {
    id: 'aqs', group: 'aqs', title: 'AQS 同步队列',
    summary: '用一个不可重入互斥器和一个两许可同步器对照独占与共享获取，再观察取消、条件等待和重新竞争。先看 state 的含义，再看队列。',
    reference: { path: 'java/util/concurrent/locks/AbstractQueuedSynchronizer.java', symbol: 'acquire(Node, …) · cancelAcquire · ConditionObject', line: 670 },
    resource: '实测通过自定义 AQS 子类读取 state 和受支持的队列监控接口。队列名称是采样结果，教学节点与箭头是抽象。源码以 OpenJDK 21 GA 为准。',
    source: `import java.util.concurrent.*; import java.util.concurrent.locks.*; // 引入 AQS 与实验闸门
class Demo { // 分别创建独占与共享实例，每个实例只走一种路径
    static final class Sync extends AbstractQueuedSynchronizer { // AQS 提供通用等待与唤醒机制
        final ConditionObject changed = new ConditionObject(); // 仅供独占实例使用
        boolean ready; // 业务条件在持锁时读写
        Sync(int initial) { setState(initial); } // 独占初值 0，共享初值 2
        protected boolean tryAcquire(int n) { // 自定义独占尝试，这里不支持重入
            if (!compareAndSetState(0, 1)) return false; // 忙时立即报告失败
            setExclusiveOwnerThread(Thread.currentThread()); return true; // 成功后登记所有者
        } // 独占获取规则结束
        protected boolean isHeldExclusively() { return getExclusiveOwnerThread() == Thread.currentThread(); } // Condition 要检查所有者
        protected boolean tryRelease(int n) { // 释放时校验持锁身份
            if (!isHeldExclusively()) throw new IllegalMonitorStateException(); // 拒绝错误释放
            setExclusiveOwnerThread(null); setState(0); return true; // 完全释放，允许框架唤醒后继
        } // 独占释放规则结束
        protected int tryAcquireShared(int n) { // 用返回值区分失败、成功、可继续共享
            for (int i = 0; i < 32; i++) { int old = getState(), left = old - n; // 有界重试
                if (left < 0 || compareAndSetState(old, left)) return left; // 负数失败，非负成功
            } throw new AssertionError(); // 防止教学循环无界运行
        } // 共享获取规则结束
        protected boolean tryReleaseShared(int n) { // 归还共享许可
            for (int i = 0; i < 32; i++) { int old = getState(); if (compareAndSetState(old, old + n)) return true; } // CAS 累加
            throw new AssertionError(); } } // 结束共享释放与同步器定义
    public static void main(String[] args) throws Exception { var m = new Sync(0); // 第一个实例表示互斥器
        m.acquire(1); // 主线程先持锁
        Thread cancel = new Thread(() -> { // 先观察一次可中断获取
            System.out.println(m.tryAcquire(1)); // 此时 CAS 必然失败
            try { m.acquireInterruptibly(1); } // 进入同步队列
            catch (InterruptedException e) { System.out.println("取消等待"); } // 取消等待并退出
        }); // 第一个等待者定义结束
        cancel.start(); queued(m, cancel); cancel.interrupt(); cancel.join(); // 确认入队后中断
        var preparing = new CountDownLatch(1); // 等待条件检查开始
        Thread waiter = new Thread(() -> { // 接下来观察条件队列
            m.acquire(1); // 按同步器规则重新竞争
            try { preparing.countDown(); // 通知主线程，等待者已取得锁
                try { while (!m.ready) m.changed.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; } // 条件不成立，释放锁并等待
                System.out.println("条件成立并重新持锁"); // signal 后仍需重新取得锁
            } finally { m.release(1); } // 完整归还锁
        }); // 等待者定义结束
        waiter.start(); queued(m, waiter); m.release(1); // 主线程释放，使等待者有机会成功
        preparing.await(); // 等待对方开始检查条件
        m.acquire(1); // 等到 await 释放锁，再由主线程持有
        try { m.ready = true; // 先修改业务状态
            m.changed.signal(); // 把条件等待者转回同步队列
        } finally { m.release(1); } // 释放后等待者才有机会恢复
        waiter.join(); // 独占部分结束
        var p = new Sync(2); // 切换到独立的两许可共享同步器
        p.acquireShared(1); // 主线程占用一份
        var held = new CountDownLatch(1); var finish = new CountDownLatch(1); // 控制共享时间
        Thread a = new Thread(() -> { // 第一名共享读者
            p.acquireShared(1); // 取得剩余的一份
            try { held.countDown(); finish.await(); } // 保持许可，直到收到结束信号
            catch (InterruptedException e) { Thread.currentThread().interrupt(); } // 响应中断
            finally { p.releaseShared(1); } }); // 读者 A 在结束前归还许可
        Thread b = new Thread(() -> { // 读者 B 等待时可以响应中断
            try { p.acquireSharedInterruptibly(1); p.releaseShared(1); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }); // 成功获取才归还
        a.start(); held.await(); b.start(); // 等到许可耗尽才启动 B
        queued(p, b); p.releaseShared(1); // B 已排队，主线程归还一份
        b.join(); finish.countDown(); // B 用完后允许 A 退出
        a.join(); // 两份许可都已归还
    } // 主流程结束
    static void queued(Sync s, Thread t) throws InterruptedException { // 教学用的有界监控
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2); // 限制轮询时间
        while (!s.isQueued(t) && System.nanoTime() < end) Thread.sleep(1); // 等到目标线程入队
        if (!s.isQueued(t)) throw new AssertionError("未观察到入队"); // 失败时中止实验
    } // 结束辅助观察
} // 示例结束`,
    steps: [
      aqsStep(24, '独占实例初始空闲', '主线程', 0, null),
      aqsStep(25, 'CAS 将 state 从 0 改为 1', '主线程', 1, '主线程'),
      aqsStep(27, '下一名竞争者尝试 CAS，值不匹配', '取消者', 1, '主线程'),
      aqsStep(28, '可中断获取失败，进入同步队列', '取消者', 1, '主线程', ['取消者']),
      aqsStep(29, '中断使等待取消', '取消者', 1, '主线程'),
      aqsStep(40, '另一个等待者排队', '主线程', 1, '主线程', ['等待者']),
      aqsStep(35, '主线程释放后，等待者竞争成功', '等待者', 1, '等待者'),
      aqsStep(36, 'await 释放锁，进入条件队列', '等待者', 0, null, [], ['等待者']),
      aqsStep(42, '主线程取得锁，准备修改业务条件', '主线程', 1, '主线程', [], ['等待者']),
      aqsStep(44, 'signal 转移等待者，但没有交出锁', '主线程', 1, '主线程', ['等待者']),
      aqsStep(37, '等待者重新获得锁后检查条件', '等待者', 1, '等待者'),
      aqsStep(46, '独占实验结束', '主线程', 0, null),
      aqsStep(47, '另建两许可同步器，state 现在表示剩余许可', '主线程', 2, null, [], [], 'shared'),
      aqsStep(48, '主线程先取一份', '主线程', 1, null, [], [], 'shared'),
      aqsStep(52, 'A 也取一份，已经没有可用许可', '读者-A', 0, null, [], [], 'shared'),
      aqsStep(58, 'B 无法获取，进入同步队列等待', '主线程', 0, null, ['读者-B'], [], 'shared'),
      aqsStep(56, '主线程释放后 B 得到许可', '读者-B', 0, null, [], [], 'shared'),
      aqsStep(60, '两名读者都已归还许可', '主线程', 2, null, [], [], 'shared'),
    ],
    conclusion: 'AQS 负责排队、取消、阻塞和恢复，子类规定 state 的含义与获取规则。OpenJDK 21 GA 的 Node 使用 status 和 waiter，并有 ExclusiveNode、SharedNode、ConditionNode 等子类。画面省略哨兵、部分链接修复与短暂自旋，不能据此推断 JVM 内部某一时刻的字段值。',
    questions: [
      ['signal 会把锁直接交给条件等待者吗？', '不会。发出通知的线程仍持有独占锁。等待者要转到同步队列，按同步器规则重新取得锁，随后 await 才能返回。'],
      ['共享获取为什么返回 int？', '负数表示失败，零表示成功但后续共享获取无法继续，正数表示成功且后续共享获取可能成功。这里选择用剩余许可数编码。'],
      ['取消后节点马上从每个链接消失吗？', '不能这样假定。OpenJDK 21 GA 的 cancelAcquire 会设置取消状态，必要时由 cleanQueue 协助整理。监控接口给出等待线程快照，无法代表原始链表。'],
      ['为什么不能直接照搬旧文章里的 waitStatus 和 SIGNAL？', '旧实现的字段与状态编码和 21 GA 有差异。应对照同一标签下的 Node、acquire、cancelAcquire 和 ConditionObject 一起阅读。'],
    ],
    pitfalls: ['框架没有规定 state 必须表示持有次数，本例的互斥器也不支持重入。', '被唤醒只表示可以继续尝试获取。抢占、公平策略和取消都会影响最终顺序。', '模型的“取消等待”针对可中断获取。条件等待者释放互斥器后即使被中断，也要重新获取它，await 才能返回或抛出中断异常。', 'getQueuedThreads 不保证返回顺序。实测中的每个采样队列最多只有一名等待者。'],
  },
]
