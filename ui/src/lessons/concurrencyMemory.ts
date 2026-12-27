import type { Lesson } from '../types'
import { step } from './concurrencyModels'

export const memoryLessons: Lesson[] = [
  {
    id: 'aba', group: 'concurrency', title: 'ABA 问题与版本戳',
    summary: '让一个引用从 A 变成 B，再恢复为原来的 A。用旧快照分别提交普通 CAS 和带版本戳的 CAS，观察两个返回值。',
    reference: { path: 'java/util/concurrent/atomic/AtomicStampedReference.java', symbol: 'compareAndSet(V, V, int, int)', line: 146 },
    source: `import java.util.concurrent.atomic.*; // 普通原子引用与带整数版本戳的原子引用
class Demo { // 本例故意重复使用字符串常量，保证恢复的是同一引用
    public static void main(String[] args) throws Exception { // 主线程充当持有旧快照的观察者
        var plain = new AtomicReference<>("A"); // 普通引用初始指向 A
        var stamped = new AtomicStampedReference<>("A", 0); // 版本戳从 0 开始
        String old = plain.get(); // 保存第一次读到的普通引用
        int[] version = new int[1]; // 用数组一起接收版本戳
        String original = stamped.get(version); // 一次读取成对的引用与版本
        Thread writer = new Thread(() -> { // 观察者暂时不提交，先让另一个线程修改
            plain.compareAndSet("A", "B"); stamped.compareAndSet("A", "B", 0, 1); // 改成 B，版本加一
            plain.compareAndSet("B", "A"); // 恢复原来的同一个 A
            stamped.compareAndSet("B", "A", 1, 2); // 也恢复 A，但版本更新为 2
        }, "修改者"); // 修改过程定义结束
        writer.start(); writer.join(); // 保证 A→B→A 已完整发生
        System.out.println(plain.compareAndSet(old, "C")); // 仍然是同一引用，比较成功
        System.out.println(stamped.compareAndSet(original, "C", version[0], version[0] + 1)); // 旧版本 0 不匹配，返回 false
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(8, '保存 A 和版本 0', { plain: 'A', stamped: 'A', version: 0, expectedVersion: 0 }),
      step(10, '另一线程把引用换成 B', { plain: 'B', stamped: 'B', version: 1 }, '修改者', { 主线程: 'WAITING', 修改者: 'RUNNABLE' }),
      step(12, '换回原来那个 A，版本仍向前走', { plain: 'A', stamped: 'A', version: 2 }, '修改者', { 主线程: 'WAITING', 修改者: 'RUNNABLE' }),
      step(15, '只检查引用，旧快照仍可提交', { plain: 'C', stamped: 'A', version: 2, plainCAS: true }),
      step(16, '同时检查引用和版本，旧快照被拒绝', { plain: 'C', stamped: 'A', version: 2, expectedVersion: 0, stampedCAS: false }),
    ],
    conclusion: 'CAS 比较当前值，无法直接回答“中间是否发生过变化”。若业务依赖历史，可以把版本与引用作为整体原子更新，并让所有写入者遵守同一个版本协议。',
    questions: [
      ['AtomicReference 比较的是 equals 还是引用身份？', '比较引用身份，即是否指向同一个对象。示例刻意复用字符串字面量 A，避免创建两个内容相同但身份不同的对象。'],
      ['为什么不能先调用 getReference 再调用 getStamp？', '两次调用之间可能发生更新，拼出的组合未必来自同一时刻。get(int[]) 能从同一个快照中取出两者。'],
      ['每次变化都必须解决 ABA 吗？', '取决于算法。如果业务只关心当前值，恢复原值可能完全安全。若其他结构依赖期间没有发生过删除和重新插入，就要考虑历史信息。'],
    ],
    pitfalls: ['版本戳不会自动增长，需要应用明确提交新版本。', 'int 版本戳有回绕风险，若版本被重用，长期保存的旧快照仍可能再次匹配。'],
  },
  {
    id: 'atomic-integer', group: 'concurrency', title: 'AtomicInteger 原子自增',
    summary: '把普通自增拆成读、算、写，安排两个线程先各读一次。再对照 incrementAndGet，观察最终值为何不同。',
    reference: { path: 'java/util/concurrent/atomic/AtomicInteger.java', symbol: 'incrementAndGet()', line: 217 },
    source: `import java.util.concurrent.CountDownLatch; import java.util.concurrent.atomic.AtomicInteger; // 闸门与原子计数器
class Demo { // 固定一种会丢失更新的交错顺序
    public static void main(String[] args) throws Exception { // 主线程最终收集结果
        int[] plain = {0}; // 普通整数放进共享数组
        var atomic = new AtomicInteger(0); // 第二个计数器支持原子读改写
        var both = new CountDownLatch(2); // 两者都读完旧值才开始写
        Runnable add = () -> { // 两个线程运行同一段逻辑
            int old = plain[0]; // 分别把 0 保存在自己的局部变量中
            both.countDown(); try { both.await(); } catch (InterruptedException e) { throw new IllegalStateException(e); } // 同步读取阶段
            plain[0] = old + 1; // 两个线程都把 1 写回，故意制造数据竞争
            System.out.println(atomic.incrementAndGet()); // 原子加一，返回各自更新后的值
        }; // 一个任务结束
        Thread a = new Thread(add), b = new Thread(add); // 构造两个执行者
        a.start(); b.start(); // 启动竞争
        a.join(); b.join(); // 等到两个增量都执行完
        System.out.println(plain[0] + " / " + atomic.get()); // 普通值为 1，原子值为 2
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(6, '普通值与原子值都从 0 开始', { plain: 0, atomic: 0 }),
      step(8, 'A 保存普通值 0，等待 B 读完', { snapshot: 0, plain: 0, atomic: 0 }, 'A', { A: 'WAITING', B: 'RUNNABLE' }),
      step(8, 'B 也保存了 0', { snapshot: 0, plain: 0, atomic: 0 }, 'B', { A: 'WAITING', B: 'RUNNABLE' }),
      step(11, '假设 A 先执行，两份计数器都变成 1', { plain: 1, atomic: 1, returned: 1 }, 'A'),
      step(11, 'B 把普通值覆盖为 1，原子值则变为 2', { plain: 1, atomic: 2, returned: 2 }, 'B'),
      step(16, '主线程汇总，普通自增丢失了一次更新', { plain: 1, atomic: 2 }),
    ],
    conclusion: '普通自增包含读取、计算和写回。两个线程都使用旧值 0 时，两次写回都可能是 1。incrementAndGet 保证单次自增不可拆分，两个成功的操作都会计入结果。',
    questions: [
      ['getAndIncrement 和 incrementAndGet 有什么区别？', '前者返回更新前的旧值，后者返回更新后的新值。两者都会原子地加一。'],
      ['单个方法原子，先 get 判断再 incrementAndGet 就安全吗？', '中间可能有其他线程修改计数。若需要统一检查上限并自增，可使用条件 CAS 重试或同一把锁保护整个操作。'],
    ],
    pitfalls: ['两次自增的返回值分别为 1 和 2，打印先后仍受调度影响。', 'AtomicInteger 只保护它自己的值，无法自动维护多个共享字段之间的约束。'],
  },
  {
    id: 'volatile', group: 'concurrency', title: 'volatile 可见性',
    summary: '先写普通字段 payload，再把 volatile 标志置为 true。读者只在看到标志之后读取数据，检查一次发布协议怎样建立可见性。',
    reference: { path: 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5', symbol: 'JLS 21 §17.4.5 · volatile 读写规则' },
    source: `import java.util.concurrent.*; import java.util.concurrent.locks.LockSupport; // 用小间隔等待降低轮询消耗
class Demo { // 单次发布，只有一个写入者
    static int payload; // 普通字段，默认值为 0
    static volatile boolean ready; // 同一个标志承担发布与获取
    public static void main(String[] args) throws Exception { // 主线程是发布者
        var started = new CountDownLatch(1); int[] result = {-1}; // 读者先报告就绪，闸门方向是读者到写者
        Thread reader = new Thread(() -> { // 创建读取线程
            long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2); started.countDown(); // 限制等待时间
            while (!ready && System.nanoTime() < end) LockSupport.parkNanos(100_000); // 反复读取发布标志
            if (ready) result[0] = payload; // 先读到 true，再读取普通字段
        }, "读者"); // 读者准备完毕
        reader.start(); started.await(); payload = 42; // 确认读者启动后写普通数据
        ready = true; // volatile 写发布之前的操作
        reader.join(); System.out.println(result[0]); // 成功读到 42，若超时则保留 -1
    } // 主流程结束
} // 示例结束`,
    steps: [
      step(6, '数据还没有准备好', { payload: 0, ready: false, received: -1 }),
      step(9, '读者观察到 false，暂不消费 payload', { ready: false, received: -1 }, '读者', { 主线程: 'RUNNABLE', 读者: 'TIMED_WAITING' }),
      step(12, '写者先写入普通字段', { payload: 42, ready: false }),
      step(13, '写者再发布 volatile 标志', { payload: 42, ready: true }),
      step(10, '读者读到 true 后再取数据', { ready: true, received: 42 }, '读者'),
      step(14, '主线程等读者结束并核对结果', { payload: 42, ready: true, received: 42 }),
    ],
    conclusion: '写者的普通写在 volatile 写之前，读者在读到同一个 volatile 标志后再读取数据。通过程序次序和跨线程同步的传递性，数据对读者可见。这里没有对多个写者提供互斥。',
    questions: [
      ['把 ready 的写入移到 payload 之前会怎样？', '读者可能先看到 true，随后读到旧的 payload。发布边只覆盖写标志之前的动作。'],
      ['改成普通 boolean 仍可能打印 42，能说明程序正确吗？', '不能。一次运行恰好看到新值并不能建立规范保证。没有正确同步时，读者可能持续看到旧标志。'],
      ['为什么不通过 sleep 或 parkNanos 传递数据？', '等待只影响调度时机，不能替代共享标志的内存语义。读取必须建立在明确的同步协议上。'],
    ],
    pitfalls: ['volatile int 的 i++ 仍是复合操作。', '一次性发布示例不能直接扩展为反复复用同一个布尔标志的多生产者队列。'],
  },
  {
    id: 'happens-before', group: 'concurrency', title: 'happens-before 先行发生',
    summary: '用普通数组往返传递一个数。沿 start 与 join 两条同步边，追踪 21 怎样交给子线程，又怎样把 42 交还主线程。',
    reference: { path: 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5', symbol: 'JLS 21 §17.4.5 · Happens-before Order' },
    source: `class Demo { // 用普通数组验证线程生命周期带来的可见性
    public static void main(String[] args) throws Exception { // 控制线程
        int[] box = new int[1]; // 先分配一个共享位置
        box[0] = 21; // 在调用 start 之前完成写入
        Thread child = new Thread(() -> { // 子线程的动作在启动边之后
            int observed = box[0]; // 读到发布给它的 21
            box[0] = observed * 2; // 在子线程终止之前写回 42
        }, "子线程"); // 子线程定义结束
        child.start(); // 启动之前的写入先行发生于子线程中的动作
        child.join(); // 成功确认子线程已经结束
        System.out.println(box[0]); // 子线程中的写入对这里可见
    } // 没有同时发生冲突访问
} // 示例结束`,
    steps: [
      step(4, '主线程准备数据', { value: 21 }, '主线程', { 主线程: 'RUNNABLE', 子线程: 'NEW' }),
      step(9, '主线程 start，前面的写入传递给子线程', { value: 21, edge: 'start' }, '主线程', { 主线程: 'RUNNABLE', 子线程: 'RUNNABLE' }),
      step(7, '子线程读 21 并写回 42', { read: 21, value: 42 }, '子线程', { 主线程: 'WAITING', 子线程: 'RUNNABLE' }),
      step(10, 'join 成功确认子线程终止', { value: 42, edge: 'join' }, '主线程', { 主线程: 'RUNNABLE', 子线程: 'TERMINATED' }),
      step(11, '主线程读取 42', { value: 42 }),
    ],
    conclusion: 'happens-before 是内存模型中的偏序。主线程的初始写通过 start 传给子线程，子线程的最终写通过终止检测传回来。两次交接都有规范保证，因此这里不需要额外的 volatile。',
    questions: [
      ['是不是先执行的动作都 happens-before 后执行的动作？', '跨线程的实际时间顺序不足以建立这种关系。要寻找程序次序、同步边及其传递闭包。'],
      ['定时 join 返回了，就可以读取最终结果吗？', '可能只是等待超时。需要确认线程已经终止，例如配合 isAlive 检查，或使用能明确返回等待结果的 API。'],
    ],
    pitfalls: ['如果主线程在 start 之后、join 之前继续写同一个数组位置，就可能与子线程的数据访问发生竞争。', 'happens-before 约束可观察结果，不能直接当作处理器逐条执行指令的时间表。'],
  },
  {
    id: 'reordering', group: 'concurrency', title: '指令重排序与内存模型',
    summary: '运行双线程存储缓冲实验。两方各先写一个字段，再读另一个字段。比较普通字段和 volatile 字段下四种结果的实际频次。',
    reference: { path: 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4', symbol: 'JLS 21 §17.4 · Memory Model' },
    resource: '普通与 volatile 各 3,072 轮，每组复用两名工作线程。首轮及之后每 512 轮汇报累计结果。机器、JIT 和调度都会影响出现频率。',
    source: `import java.util.concurrent.*; import java.util.Arrays; // 屏障控制各轮边界，数组保存结果分布
class Demo { // 每轮开始前两个字段都为 0
    static int x, y, a, b; // 普通测试字段和两个读取结果
    static volatile int vx, vy; // 作为对照的 volatile 字段
    public static void main(String[] args) throws Exception { // 同一程序依次运行两种试验
        for (boolean ordered : new boolean[]{false, true}) { // 先普通字段，后 volatile 字段
            int n = 3072; int[] counts = new int[4]; // 有限轮次，按 00、01、10、11 计数
            Phaser gate = new Phaser(2); // 只让两名工作线程会合，主线程等待最后的汇总
            Thread first = new Thread(() -> { // A 还负责在轮次边界重置和计数
                for (int i = 0; i < n; i++) { x = y = vx = vy = 0; sync(gate); // 重置完成后才进入待测区
                    if (ordered) { vx = 1; a = vy; } // volatile 对照组，先写左侧再读右侧
                    else { x = 1; a = y; } // 普通字段，中途不加锁也不打印
                    sync(gate); // 等待两个读取都已完成，发布本轮各自的结果
                    counts[2 * a + b]++; // 只由 A 统计，下一轮开始前不会覆盖本轮的 b
                } }, "A"); // 第一名参与者
            Thread second = new Thread(() -> { // B 操作相反的两个字段
                for (int i = 0; i < n; i++) { // B 和 A 执行相同轮数
                    sync(gate); // 等到 A 重置完，双方才可以继续
                    if (ordered) { vy = 1; b = vx; } else { y = 1; b = x; } // B 先写右侧再读左侧
                    sync(gate); // 写入本轮读取结果后才能进入下一轮等待
                } }, "B"); // 第二名参与者
            first.start(); second.start(); // 两个线程在本组的所有轮次内复用
            first.join(); second.join(); System.out.println(Arrays.toString(counts)); // 按 00、01、10、11 的顺序输出真实频次
        } // 切换字段类型
    } // 实验结束
    static void sync(Phaser gate) { // 只在一轮的前后同步
        int phase = gate.arrive(); // 到达本轮阶段边界，记录阶段号
        for (int i = 0; i < 128 && gate.getPhase() == phase; i++) Thread.onSpinWait(); // 对接近同时到达的情形短暂自旋
        try { gate.awaitAdvanceInterruptibly(phase, 2, TimeUnit.SECONDS); } // 若阶段还未推进，进入有时限的等待
        catch (Exception e) { throw new IllegalStateException(e); } // 发生超时或中断时结束本次测试
    } // 会合辅助方法结束
} // 示例结束`,
    steps: [
      step(10, '手推一种普通字段允许的结果。下面是可见性模型，不表示某台机器执行过的指令', { x: 0, y: 0, fields: '普通' }),
      step(12, 'A 执行 x = 1，但 B 还未观察到它', { 'A 写 x': 1, 'B 可见 x': 0 }, 'A'),
      step(19, 'B 执行 y = 1，A 也还未观察到它', { 'B 写 y': 1, 'A 可见 y': 0 }, 'B'),
      step(12, 'A 读取 y 的初值', { a: 0 }, 'A'),
      step(19, 'B 同样读取 x 的初值，得到 00', { a: 0, b: 0 }, 'B'),
      step(11, '改成两个 volatile 字段。若双方都读到 0，就要求两个写入互相排在对方之后，无法形成合法同步全序', { fields: 'volatile', '允许 00': false }),
    ],
    conclusion: '普通字段存在数据竞争，双方都读到初值是允许的结果，但很多运行不会出现。两个变量都使用 volatile 后，同步动作要满足与程序次序一致的全序，00 被排除。实验记录结果分布，无法单独判定是编译器、处理器还是存储缓冲造成了某个结果。',
    questions: [
      ['为何每轮都要让两方会合两次？', '第一次确保重置完成，第二次确保双方都已写入读取结果。B 进入下一轮时会等 A 完成统计和重置。两个会合点之间的待测写和读没有额外同步。'],
      ['一百万次没出现 00，能证明普通字段安全吗？', '不能。调度偏好、机器架构、JIT 编译阶段和测量开销都会影响观测。允许的执行由内存模型决定。'],
      ['两个字段都使用 volatile，11 还可能出现吗？', '可以。若两个写都发生在两个读之前，两名线程都能读到 1，这符合各自的程序次序。'],
    ],
    pitfalls: ['不要在待测的写与读之间插入 println。输出内部的同步会改变试验。', '不能把“本次观察到 00”直接解释成某两条具体机器指令交换了顺序。'],
  },
]
