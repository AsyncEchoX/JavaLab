import type { Lesson } from '../types'
import { collectorSteps, hotspot, stage, step } from './jvmModel'

const algorithm = '纯教学模型，8 个等长槽、一条根链。Java 代码在数组上模拟算法，不描述一次实际的 HotSpot 回收。'
const allocation = `class Batches { // 由子 JVM 在特定收集器配置下运行
    public static void main(String[] args) { // 采样由实验框架补充
        byte[][] keep = new byte[10][]; // 每一批只跨轮次保留一个数组
        for (int round = 0; round < keep.length; round++) { // 固定为十轮
            var batch = new byte[48][]; // 本轮临时对象集合
            for (int i = 0; i < batch.length; i++) batch[i] = new byte[96 * 1024]; // 分配 4.5 MiB 载荷
            keep[round] = batch[0]; // 将其中一个保留到下一次回收
            java.lang.ref.Reference.reachabilityFence(batch); } // 本次采样前不让临时数组提前消失
        System.gc(); // 显式请求 GC，可对照原因与前后堆量
        java.lang.ref.Reference.reachabilityFence(keep); // 保证保留组一直存活到此处
    }
}`
const generations = ['分配', '年轻代回收', '继续存活', '晋升候选']
const g1 = ['空闲区', '新分配', '选择回收集', '转移存活对象']
const retention = ['空缓存', '持续增长', '仍然可达', '清空缓存']
const oom = ['设定上限', '保留载荷', '分配失败', '解除引用']
const overflow = ['调用', '递归', '栈耗尽', '展开']
const compilation = ['执行', '收集反馈', '编译', '后续调用']

export const memoryLessons: Lesson[] = [
  {
    id: 'mark-sweep', group: 'jvm', title: '标记清除',
    summary: '从根依次标记 A、C、E，清除其余三个对象。数一数空槽，再试着为一个需要连续 4 槽的对象找位置。',
    reference: hotspot('gc/serial/markSweep.cpp', 187, 'MarkSweep::mark_and_push · 对照标记阶段'),
    resource: algorithm, simulationOnly: true,
    source: `class Sweep { // 用一个字符表示一个等长对象
    public static void main(String[] args) { // 只处理下面这张小图
        char[] heap = "ABCDEF..".toCharArray(); // 句点表示空闲槽
        int[] next = {2,3,4,5,-1,-1,-1,-1}; // A → C → E，B → D → F
        boolean[] marked = new boolean[heap.length]; // 一个位对应一个槽
        for (int p = 0; p != -1 && !marked[p]; p = next[p]) { // 从唯一根 A 出发
            marked[p] = true; // 标记本轮可达对象
        }
        for (int i = 0; i < heap.length; i++) { // 线性扫描堆
            if (!marked[i]) heap[i] = '.'; // 清除未标记对象，存活对象不搬动
        }
        System.out.println(heap); // A.C.E...，空槽分散
    }
}`,
    steps: collectorSteps('mark-sweep'),
    conclusion: '本模型省去了移动存活对象的成本，代价是空闲空间可能分散。OpenJDK 链接仅用于对照标记遍历，不能把 Serial 老年代的完整流程归结为此模型。',
    questions: [
      ['为什么总空闲空间够大还可能分配失败？', '若要求单块连续空间，必须比较最长空闲区间。本例总计 5 个空槽，最长只有 3 个。'],
      ['遇到循环引用会无限标记吗？', '不会。先检查标记，再访问后继。真实对象图还需工作队列等结构处理多个字段。'],
    ],
    pitfalls: ['标记的含义是从根可达，不能用被引用次数代替。', '这个示例不包含并发写入、写屏障、弱引用处理等细节。'],
  },
  {
    id: 'copying', group: 'jvm', title: '复制算法',
    summary: '沿同一条根链把存活对象依次复制到目标区，再切换根与后继的槽号。对照标记清除后的碎片。',
    reference: hotspot('gc/serial/defNewGeneration.cpp', 921, 'DefNewGeneration::copy_to_survivor_space'),
    resource: algorithm, simulationOnly: true,
    source: `class Copy { // 用数组表示两个区域
    public static void main(String[] args) { // 这个示例的链没有环和共享子节点
        char[] from = "ABCDEF..".toCharArray(); // 原区域
        int[] next = {2,3,4,5,-1,-1,-1,-1}; // 根为槽 0
        char[] to = "........".toCharArray(); // 预留的目标区
        int[] moved = new int[8]; int write = 0; // 为新链记录后继，维护写指针
        for (int p = 0; p != -1; p = next[p]) { // 只追踪存活链
            to[write] = from[p]; // 复制到目标区连续空位
            moved[write] = next[p] == -1 ? -1 : write + 1; write++; // 记录新链接
        }
        from = to; next = moved; // 根仍是槽 0，改用目标区和新的链接
        System.out.println(from); // ACE.....，旧区域可整体复用
    }
}`,
    steps: collectorSteps('copying'),
    conclusion: '示例只复制了 3 个存活对象，目标区的空闲空间连续。完整实现必须解决共享引用、循环、转发记录与目标区不足等情况。',
    questions: [
      ['为什么适合短命对象较多的区域？', '存活量小意味着搬移量小，旧区域的剩余空间可以整体回收。'],
      ['为什么两个引用不能各自复制同一对象？', '必须保持对象身份与别名关系。通常用转发信息让后续访问找到已经复制到的新地址。'],
    ],
    pitfalls: ['真实的年轻代不一定平分成两个等大区域。', '复制后必须更新指向存活对象的引用。'],
  },
  {
    id: 'mark-compact', group: 'jvm', title: '标记整理',
    summary: '标记同一组存活对象，再向低槽号滑动。比较搬移前后的指针和最长连续空闲空间。',
    reference: hotspot('gc/g1/g1FullCollector.cpp', 204, 'G1FullCollector::collect · Full GC 阶段'),
    resource: algorithm, simulationOnly: true,
    source: `class Compact { // 用写指针模拟向前整理
    public static void main(String[] args) { // 固定示例中存活链恰好按槽号递增
        char[] heap = "ABCDEF..".toCharArray(); // 待整理区域
        int[] next = {2,3,4,5,-1,-1,-1,-1}; // 唯一入口为槽 0
        boolean[] marked = new boolean[8]; // 保存可达性
        for (int p = 0; p != -1 && !marked[p]; p = next[p]) { // 从根遍历
            marked[p] = true; // 标记存活槽
        }
        int write = 0; // 下一个目标槽号
        for (int i = 0; i < heap.length; i++) if (marked[i]) { // 只保留已标记的槽
            heap[write] = heap[i]; if (write != i) heap[i] = '.'; // 目标不超过当前扫描位置
            next[write] = next[i] == -1 ? -1 : write + 1; // 重新建立固定链的后继
            write++; // 继续寻找下一个存活对象
        }
        java.util.Arrays.fill(heap, write, heap.length, '.'); // 统一释放尾部槽
        System.out.println(heap); // 输出 ACE.....
    }
}`,
    steps: collectorSteps('mark-compact'),
    conclusion: '按本例顺序整理后，5 个空槽相邻，最大连续空间扩大。真实 G1 Full GC 有独立的标记、准备、指针调整与整理阶段，不能把本例步骤当作精确实现顺序。',
    questions: [
      ['整理为什么要关心对象之间的引用？', '对象位置变化后，旧地址可能不再指向原对象。所有受影响的引用必须对应到新位置。'],
      ['复制和整理都能得到连续空间，代价相同吗？', '复制通常需要额外目标空间。滑动整理需要定位目标、调整指针并处理同一区域内的搬移。'],
    ],
    pitfalls: ['一次常规 G1 年轻代收集不等于这里的整堆整理。', '连续空间改善不说明本次停顿一定更短。'],
  },
  {
    id: 'generational', group: 'jvm', title: '分代垃圾回收',
    summary: '每轮分配 48 个数组，只保留 1 个跨轮次存活。查看 Eden、Survivor 和老年代池的实际使用量。',
    reference: hotspot('gc/serial/defNewGeneration.cpp', 727, 'Serial · DefNewGeneration::collect（对照）'),
    resource: '实验进程使用 G1、128 MiB 最大堆，十批累计分配约 45 MiB 载荷。源码链接指向 Serial 的年轻代机制，用于比较实现。',
    source: allocation,
    steps: [
      step(6, '教学模型把普通小对象先放入年轻代。', { '本批数组': 48 }, stage(generations, 0, 'Eden')),
      step(7, '假设本次回收时，只有一个数组还由 keep 引用。', { '跨轮保留': 1 }, stage(generations, 1, '48 → 1')),
      step(8, '若幸存区容量与策略允许，存活者可进入幸存区。', { '示例年龄': 1 }, stage(generations, 2, 'Survivor')),
      step(9, '继续存活的对象可能晋升，时机取决于策略和空间。', { '晋升': '可能' }, stage(generations, 3, 'Old')),
    ],
    conclusion: '分代策略利用许多对象生命周期很短的经验。运行时图展示池总量，同一个对象的年龄、具体去向和晋升阈值不在这些指标中。',
    questions: [
      ['对象是否一定在 Eden 分配？', '不一定。收集器和对象大小都会影响分配策略，例如 G1 有专门处理大对象的路径。'],
      ['年轻代回收为什么需要关心老年代？', '老年代对象可能引用年轻代对象。记忆集、卡表等机制帮助识别跨代引用，避免漏掉存活对象。'],
    ],
    pitfalls: ['不能用一次曲线跳变认定某个特定对象晋升。', '不同收集器没有统一固定的幸存年龄。'],
  },
  {
    id: 'g1', group: 'jvm', title: 'G1 与 JFR 事件',
    summary: '从十轮数组分配走到 GC 请求，在 JFR 表中选一个 GC 编号，核对原因、停顿和回收前后堆使用量。',
    reference: hotspot('gc/g1/g1CollectedHeap.cpp', 1731, 'G1CollectedHeap::collect'),
    resource: '子 JVM 使用 G1 与 JFR。累计数组载荷约 45 MiB，JFR 录制上限设为 8 MiB。列表最多保留 100 条匹配详情，部分 GC 编号可能缺少前后事件，可再核对 GC 日志。',
    source: allocation,
    steps: [
      step(3, '将堆看作若干同等大小的 Region，角色可变。', { '区域': '空闲' }, stage(g1, 0, 'Region')),
      step(6, '本模型给新分配准备 Eden 区域。', { '区域': 'Eden' }, stage(g1, 1, '分批分配')),
      step(7, '演示一次年轻代回收，将相关区域纳入回收集。', { '集合': '年轻代示例' }, stage(g1, 2, 'Collection Set')),
      step(8, '追踪存活对象并转移，原区域在成功转移后可以重新利用。', { '转移': '成功示例' }, stage(g1, 3, 'Evacuation')),
      step(9, '最后的显式请求可能走不同回收路径，用真实日志判断。', { '请求': 'System.gc()' }, stage(g1, 2, '观察 cause')),
    ],
    conclusion: 'G1 按区域组织堆，年轻代、混合与 Full GC 的路径各异。JFR 与 GC 日志可按 GC 编号对照，重叠的总耗时和暂停阶段不能简单相加。',
    questions: [
      ['最大停顿时间目标是硬上限吗？', '它是启发式策略的目标。存活集、分配速率和可用空间等条件可能让停顿超过它。'],
      ['并发标记时所有应用线程都停止吗？', '并发阶段可以与应用重叠，仍有需要暂停应用线程的阶段，例如重新标记。'],
      ['为什么 JFR 表里有时长为零的行？', 'HeapSummary 等记录描述一个时刻的状态，不是持续一段时间的暂停事件。'],
    ],
    pitfalls: ['看到 System.gc() 不能据此断定具体收集类型，需查看日志原因和配置。', 'JFR 的内部阶段可能相互包含，不应重复计算停顿。'],
  },
  {
    id: 'memory-leak', group: 'jvm', title: '内存泄漏与缓存保留',
    summary: '静态列表不断保留已用完的数组。对比清空前后的元素数、有效载荷和实际已用堆。',
    reference: { path: 'java/util/ArrayList.java', symbol: 'ArrayList.clear', line: 731 },
    resource: '最多保留 32 项，每项 256 KiB。实验限制在 8 MiB 数组载荷，不会持续增长。',
    source: `import java.util.ArrayList; // 动态列表在这里模拟没有过期策略的缓存
class Cache { // 应用类加载器在整个实验中存活
    static final ArrayList<byte[]> items = new ArrayList<>(); // 静态字段长期保留列表
    public static void main(String[] args) { // 每轮模拟一批已结束的请求
        for (int i = 0; i < 8; i++) { // 最多八轮
            for (int j = 0; j < 4; j++) items.add(new byte[256 * 1024]); // 增加 1 MiB 载荷
            if (i == 3 || i == 7) System.gc(); // 仍由列表持有，回收请求不会清空列表
        }
        items.clear(); // 移除元素引用，底层数组容量可能保留
        System.gc(); // 再请求 GC 并比较前后观测值
    }
}`,
    steps: [
      step(3, '静态列表目前没有元素。', { cacheSize: 0 }, stage(retention, 0, 'size = 0')),
      step(6, '四轮后缓存保留 16 个载荷。', { cacheSize: 16, '载荷 MiB': 4 }, stage(retention, 1, '4 MiB')),
      step(7, '八轮后请求 GC，列表内的 32 个对象仍强可达。', { cacheSize: 32, '载荷 MiB': 8 }, stage(retention, 2, '8 MiB')),
      step(9, '列表移除对象引用，业务载荷不再由该缓存持有。', { cacheSize: 0, '载荷 MiB': 0 }, stage(retention, 3, 'size = 0')),
    ],
    conclusion: '垃圾收集器无法判断业务是否还需要一个仍然强可达的对象。诊断要结合长期趋势、持有关系和业务规则，单次短期上涨不足以下结论。',
    questions: [
      ['内存泄漏与 OOM 一定同时发生吗？', '泄漏可以很久才导致资源耗尽，突发的大额分配也可能在没有泄漏时触发 OOM。'],
      ['如何减少这种风险？', '设置容量和过期策略，确保异常路径也释放资源，并监控缓存命中率和实际保留量。'],
    ],
    pitfalls: ['清空列表后，堆已用量未必立刻下降。', 'clear 清除元素引用，并不保证立即缩减底层数组。'],
  },
  {
    id: 'oom', group: 'jvm', title: 'OutOfMemoryError',
    summary: '在受限子 JVM 中保留固定大小的数组，观察实际分配失败和清理后的运行状态。优先使用云端回放。',
    resource: '仅在独立子 JVM 中运行，最大堆 32 MiB，最多尝试 256 次，超时 15 秒。低功耗设备建议只看回放。',
    reference: { path: 'java/lang/OutOfMemoryError.java', line: 40, symbol: 'OutOfMemoryError' },
    source: `class HeapLimit { // 只在受限子 JVM 演示堆分配失败
    public static void main(String[] args) { // 直接启动此示例会被下一行拦下
        if (!Boolean.getBoolean("javalab.worker") || Runtime.getRuntime().maxMemory() > 48L * 1024 * 1024) return; // 确认隔离环境与小堆
        byte[][] hold = new byte[256][]; // 硬性限制对象数量
        try { // 预期的分配失败发生在此作用域
            for (int i = 0; i < hold.length; i++) hold[i] = new byte[256 * 1024]; // 持续保留每个载荷
            java.lang.ref.Reference.reachabilityFence(hold); // 保证数组在分配阶段存活
        } catch (OutOfMemoryError e) { // 接住受控实验中的错误，此刻不做日志拼接
            for (int i = 0; i < hold.length; i++) hold[i] = null; // 立即解除全部载荷引用
            System.gc(); System.out.println(e.getClass().getName()); // 清理后尝试记录错误
        }
    }
}`,
    steps: [
      step(3, '子 JVM 设定 32 MiB 最大堆，框架也占用其中一部分。', { '堆上限 MiB': 32 }, stage(oom, 0, '-Xmx32m')),
      step(6, '强持有数组，初始 16 个数组只计算载荷为 4 MiB。', { blocks: 16 }, stage(oom, 1, '4 MiB')),
      step(8, '假设剩余可用空间不足且无法满足下一次数组分配。', { '错误': 'OutOfMemoryError' }, stage(oom, 2, 'Java heap space')),
      step(9, '解除引用，之后才尝试发送诊断信息。', { blocks: 0 }, stage(oom, 3, '释放载荷')),
    ],
    conclusion: '本实验演示 Java 堆分配失败。子进程在受控情况下完成清理并回报，不代表生产进程遇到 OOM 后能可靠继续提供服务。',
    questions: [
      ['为什么实际载荷可能远小于 32 MiB？', '最大堆还须容纳框架、对象头、数组、对齐和收集器所需空间，剩余区域也不一定满足分配。'],
      ['增大 -Xmx 能解决所有 OOM 吗？', '不能。元空间、本机线程、直接内存等也可能耗尽，应先看错误信息和对应资源。'],
    ],
    pitfalls: ['在内存已经耗尽时，拼接日志、触发类加载甚至链接新方法都可能再次申请内存。', '生产系统的 OOM 处置应按可用性与诊断策略设计，不能直接复制实验恢复逻辑。'],
  },
  {
    id: 'stack-overflow', group: 'jvm', title: 'StackOverflowError',
    summary: '在独立线程栈上进行有上限的深递归。记录最后成功进入的层数，再观察异常向外展开后还能否发送事件。',
    resource: '子 JVM 以 -Xss512k 启动，递归硬上限 100000 层，达到任一限制即停止。建议先看云端回放。',
    reference: { path: 'java/lang/StackOverflowError.java', symbol: 'StackOverflowError', line: 34 },
    source: `class StackLimit { // 只在受控子进程演示
    static int depth; // 记录最后一次成功进入方法的层数
    static int descend() { // 每次递归调用需要新的逻辑栈帧
        if (++depth == 100_000) return 0; // 设定独立硬上限
        return 1 + descend(); // 等待更深层结果，当前帧不能正常返回
    }
    public static void main(String[] args) { if (!Boolean.getBoolean("javalab.worker")) return; // 限定实验环境
        try { descend(); } catch (StackOverflowError e) { System.out.println(depth); } // 展开后再报告最后深度
        System.out.println("已退出递归"); // 这行能否到达也是观察点
    }
}`,
    steps: [
      step(3, '第一次调用进入方法。', { depth: 1 }, stage(overflow, 0, 'descend()')),
      step(5, '调用链继续增长，上一帧始终等待下一帧。', { depth: 4 }, stage(overflow, 1, '4 层示意')),
      step(8, '假设下一帧超过允许的栈范围。具体层数以实测为准。', { '错误': 'StackOverflowError' }, stage(overflow, 2, '栈空间不足')),
      step(9, '异常沿调用链展开，执行流回到调用方。', { '活动递归帧': 0 }, stage(overflow, 3, '回到 main')),
    ],
    conclusion: '递归深度受每层栈消耗和可用栈空间影响。实际栈深随平台、编译状态、启动配置与方法实现变化。',
    questions: [
      ['为什么 -Xmx 对这个例子帮助有限？', '它设置的是 Java 堆上限。此例触发的是递归方法所需的线程栈空间不足。'],
      ['增加 -Xss 有代价吗？', '可能增加每个平台线程需要保留的地址空间，影响可创建线程总量。更可靠的做法是限制递归深度或改用迭代。'],
    ],
    pitfalls: ['一次观测的层数不代表该机器上的通用安全深度。', '不能把图中的层数直接除以栈上限来计算准确帧大小。'],
  },
  {
    id: 'jit', group: 'jvm', title: 'JIT 即时编译',
    summary: '反复调用 hot，比较编译时间累计值，在 JFR 中搜索 JvmDiagnostics.hot，查看编译器、级别和尝试结果。',
    reference: {
      path: 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.management/share/classes/java/lang/management/CompilationMXBean.java#L100',
      symbol: 'CompilationMXBean.getTotalCompilationTime',
    },
    resource: '共 40 万次轻量整数调用。JFR 显示最多 100 条 jdk.Compilation，优先保留本例 hot 方法相关事件。示例类为 Warmup，采样代码中的类名是 JvmDiagnostics。',
    source: `class Warmup { // 用一个可重复的纯整数函数观察编译活动
    static int hot(int x) { return (x * 31 + 7) ^ (x >>> 3); } // 每次把上轮结果带入计算
    static volatile int checksum; // 保存可观察结果
    public static void main(String[] args) { // 本例不比较纳秒性能
        var compiler = java.lang.management.ManagementFactory.getCompilationMXBean(); // 可能没有可用编译器
        int result = 1; // 固定计算起点
        for (int r = 0; r < 8; r++) { // 分批预热并取样
            for (int i = 0; i < 50_000; i++) result = hot(result + i); // 每轮调用 5 万次
            checksum = result; // 将计算结果发布到可观察字段
            if (compiler != null && compiler.isCompilationTimeMonitoringSupported()) System.out.println(compiler.getTotalCompilationTime()); // JVM 累计时间
        }
    }
}`,
    steps: [
      step(5, '先确认是否有即时编译器及可用的计时信息。', { '阶段': '读取环境' }, stage(compilation, 0, 'CompilationMXBean')),
      step(8, '方法被反复调用，虚拟机可积累运行反馈。', { '调用次数': 50000 }, stage(compilation, 1, 'hot(int)')),
      step(8, '教学示例假设编译器选择该方法并生成机器码。', { '编译': '一种可能' }, stage(compilation, 2, '编译任务')),
      step(9, '后续调用可能使用编译代码，也可能被内联到调用者。', { '调用次数': 400000 }, stage(compilation, 3, '观察 JFR')),
    ],
    conclusion: '累计编译时间覆盖整个 JVM 的编译活动，不能直接归因于 hot。jdk.Compilation 记录编译尝试。判断是否成功要看结果标记，旧回放可能未保存该字段。编译成功也不能说明提速倍数。',
    questions: [
      ['达到某个调用次数就一定会编译吗？', '没有这样的统一保证。分层策略、调用和回边计数、资源限制、内联与编译队列都会影响决策。'],
      ['为什么同一方法可能出现多次编译？', '分层编译可以先采用成本较低的优化，再根据反馈触发更高层级的优化或重新编译。'],
      ['为什么不用这次实验比较性能？', '预热、JFR、日志及执行环境都会干扰计时。可靠微基准还需叉开进程、控制测量阶段并检查结果消除等问题。'],
    ],
    pitfalls: ['没有看到 hot 事件，只能说明录制窗口内没有捕获到匹配项。', '编译级别不等同于业务吞吐量。'],
  },
]
