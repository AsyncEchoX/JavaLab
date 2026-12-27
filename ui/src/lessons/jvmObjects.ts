import type { Lesson } from '../types'
import { hotspot, jvms, step, type JvmEdge, type JvmGraph, type JvmLayout, type JvmNode } from './jvmModel'

function node(id: string, label: string, detail: string, role: string, column: number, row: number): JvmNode {
  return { id, label, detail, role, column, row }
}
function edge(from: string, to: string, label: string, kind = 'strong'): JvmEdge {
  return { from, to, kind, label }
}
function graph(nodes: JvmNode[], edges: JvmEdge[]): JvmGraph {
  return { type: 'graph', nodes, edges }
}

function account(name: string, points: number, ready = false) {
  return graph([
    node('local', ready ? 'account' : 'this', ready ? '调用者' : '构造器', 'root', 0, 0),
    node('account', 'Account', 'points = ' + points, 'object', 1, 0),
    node('field', 'name', name, name === 'null' ? 'empty' : 'object', 2, 0),
  ], [edge('local', 'account', '引用'), ...(name === 'null' ? [] : [edge('account', 'field', '字段')])])
}

function aliases(value: number, second: 'same' | 'new' | 'none') {
  const nodes = [
    node('a', 'a', '局部变量', 'root', 0, 0),
    node('b', 'b', second === 'none' ? 'null' : '局部变量', second === 'none' ? 'empty' : 'root', 0, 1),
    node('first', 'Box A', 'value = ' + value, 'object', 1, 0),
  ]
  const edges = [edge('a', 'first', '引用')]
  if (second === 'new') nodes.push(node('second', 'Box B', 'value = 13', 'object', 1, 1))
  if (second !== 'none') edges.push(edge('b', second === 'same' ? 'first' : 'second', '引用'))
  return graph(nodes, edges)
}

export function roots(field: boolean, local: boolean, cleared = false, queued = false) {
  const strong = field || local
  const edges: JvmEdge[] = []
  if (field) edges.push(edge('static', 'target', '强'))
  if (local) edges.push(edge('local', 'target', '强'))
  if (!cleared) edges.push(edge('weak', 'target', '弱', 'weak'))
  if (queued) edges.push(edge('weak', 'queue', '入队', 'queue'))
  return graph([
    node('static', '静态字段', field ? 'staticRoot' : 'null', field ? 'root' : 'empty', 0, 0),
    node('local', '活动栈帧', local ? 'local' : '已返回', local ? 'root' : 'empty', 0, 1),
    node('target', '目标对象', strong ? '有强路径' : cleared ? '弱引用已清除' : '无已知强路径',
      strong ? 'object' : cleared ? 'empty' : 'candidate', 1, 0),
    node('weak', '弱引用', cleared ? '已清除' : '仍指向目标', 'weak', 1, 1),
    node('queue', '引用队列', queued ? '收到通知' : '尚未取到', queued ? 'object' : 'empty', 2, 1),
  ], edges)
}

function cycle(connected: boolean, cleared = false) {
  const role = cleared ? 'empty' : connected ? 'object' : 'candidate'
  return graph([
    node('anchor', 'anchor', connected ? 'head → A' : 'head = null', 'root', 0, 0),
    node('a', '节点 A', cleared ? '弱引用已清除' : 'next → B', role, 1, 0),
    node('b', '节点 B', cleared ? '不再可达' : 'next → A', role, 2, 0),
  ], [...(connected ? [edge('anchor', 'a', 'head')] : []),
    ...(cleared ? [] : [edge('a', 'b', 'next'), edge('b', 'a', 'next')])])
}

function strengths(stage: number) {
  const nodes: JvmNode[] = []
  const edges: JvmEdge[] = []
  const kinds = ['strong', 'soft', 'weak', 'phantom']
  const labels = ['强引用', '软引用', '弱引用', '虚引用']
  kinds.forEach((kind, i) => {
    const held = i === 0 || stage === 0
    const cleared = stage >= 2 && i >= 2 || stage === 3 && i === 1
    nodes.push(node('r' + i, labels[i], kind, i === 0 ? 'root' : 'weak', 0, i),
      node('t' + i, '目标 ' + (i + 1), held ? '强可达' : cleared ? '已清除' : '暂未清除',
        held ? 'object' : cleared ? 'empty' : 'candidate', 1, i))
    if (!cleared) edges.push(edge('r' + i, 't' + i, labels[i], kind))
  })
  return graph(nodes, edges)
}

function layout(index: number): JvmLayout {
  return {
    type: 'layout', alignment: 8, bytes: 32, index,
    regions: [
      { offset: 0, bytes: 12, label: '对象头', kind: 'header' },
      { offset: 12, bytes: 4, label: 'int id', kind: 'field' },
      { offset: 16, bytes: 8, label: 'long stamp', kind: 'field' },
      { offset: 24, bytes: 1, label: 'byte flags', kind: 'field' },
      { offset: 25, bytes: 3, label: '内部空隙', kind: 'padding' },
      { offset: 28, bytes: 4, label: 'Object ref', kind: 'field' },
    ],
  }
}

const gcResource = '图中连线按示例的赋值关系绘制，清除与出队由引用 API 检查。System.gc() 仅发出请求，真实结果可能不同。'

export const objectLessons: Lesson[] = [
  {
    id: 'object-create', group: 'jvm', title: '对象创建',
    summary: '进入构造器先读默认值，再给字段赋值。观察从 this 到调用者 account 的引用变化。',
    reference: jvms('6.5.new', 'new 指令'),
    source: `class Account { // 声明一个普通 Java 对象
    int points; // int 实例字段在赋值前默认为 0
    String name; // 引用字段默认值是 null
    Account() { // 隐式调用父类构造器后进入这里
        System.out.println(points + " / " + name); // 先读尚未显式赋值的字段
        name = "小林"; // 让 name 引用一个字符串
        points = 21; // 修改当前对象的整型字段
    }
    public static void main(String[] args) { // 由调用者请求新对象
        Account account = new Account(); // 构造器正常完成后把引用保存到局部变量
        System.out.println(account.points); // 观察初始化结果
    }
}`,
    steps: [
      step(5, '进入构造器时两个字段仍保留默认值。', { points: 0, name: 'null' }, account('null', 0)),
      step(6, '设置引用字段，整数仍为 0。', { points: 0, name: '小林' }, account('小林', 0)),
      step(7, 'points 更新到 21。', { points: 21, name: '小林' }, account('小林', 21)),
      step(10, '构造器完成，调用方持有创建好的对象。', { points: 21, name: '小林' }, account('小林', 21, true)),
    ],
    conclusion: '实例字段先有默认值，构造过程再按语言规则执行初始化。观察字段值不能直接推断本次分配是否使用 TLAB。',
    questions: [
      ['new 和构造器调用是同一条指令吗？', '常见字节码先用 new 创建未初始化实例，随后通过 invokespecial 调用实例初始化方法。'],
      ['为什么局部变量没有这样的默认值可读？', 'Java 要求局部变量在读取前满足确定赋值规则。实例字段和数组元素才有规定的默认值。'],
    ],
    pitfalls: ['identityHashCode 只是身份哈希，可能冲突，也不表示对象地址。', '不要在构造过程中向其他线程发布尚未完成初始化的 this。'],
  },
  {
    id: 'object-layout', group: 'jvm', title: '对象内存布局',
    summary: '用 JOL 核对字段偏移，比较声明顺序和实际布局，找出为了对齐而保留的空隙。',
    reference: hotspot('oops/oop.hpp', 52, 'HotSpot · oopDesc'),
    resource: '使用随附的 JOL 0.17。禁用动态附加与 SA，读取实际字段偏移，浅大小、对象头与对齐按 JOL 的 VM 探测结果估算。',
    source: `import org.openjdk.jol.info.ClassLayout; // 来自应用所带的 jol-core 0.17
class LayoutSample { // 不同类型与顺序有助于观察排列
    byte flags = 3; // 声明在首位，偏移不一定最小
    int id = 21; // int 需要 4 个字节
    long stamp = 1; // long 占用 8 个字节
    Object ref = new Object(); // 本对象中只保存引用，引用宽度由 VM 决定
    public static void main(String[] args) { // 在独立的实验进程查看布局
        var sample = new LayoutSample(); // 创建待测对象
        var layout = ClassLayout.parseInstance(sample); // 取得对象头、各字段偏移和浅大小
        System.out.println(layout.toPrintable()); // 实验界面按偏移绘制字节图
    }
}`,
    steps: [
      step(9, '假设对象头 12 B、对象按 8 B 对齐、引用宽度为 4 B。', { headerBytes: 12 }, layout(0)),
      step(4, '用 4 B 的 id 填到偏移 12。', { offset: 12, bytes: 4 }, layout(1)),
      step(5, 'stamp 从偏移 16 开始，占 8 B。', { offset: 16, bytes: 8 }, layout(2)),
      step(3, 'flags 在这个示例中排在偏移 24。', { offset: 24, bytes: 1 }, layout(3)),
      step(9, '保留 3 B 空隙，使下一个引用对齐。', { offset: 25, bytes: 3 }, layout(4)),
      step(6, 'ref 到偏移 31 为止，浅大小为 32 B。', { offset: 28, shallowBytes: 32 }, layout(5)),
    ],
    conclusion: '字段可能重排，padding 也计入浅大小。对照运行时选项再解读结果，切换 JVM 构建、压缩指针或对象对齐规则都可能改变布局。',
    questions: [
      ['浅大小是否包含 ref 指向的对象？', '只包含字段本身的引用宽度。目标对象拥有自己的布局与生命周期。'],
      ['对象头通常保存什么？', '在常规 HotSpot 21 下可概括为标记信息和类型信息。数组还需要长度，具体布局依实现而定。'],
    ],
    pitfalls: ['示意的 12 B 对象头与 32 B 浅大小不能当作跨平台常量。', 'Java 语言没有规定同一类字段必须按声明顺序存储。'],
  },
  {
    id: 'references', group: 'jvm', title: '对象引用与别名',
    summary: '先让 a、b 指向同一个 Box，再修改字段、重绑 b、最后清空 b。逐步比较 == 与字段值。',
    reference: { path: 'java/lang/System.java', symbol: 'System.identityHashCode', line: 684 },
    source: `class Box { // 示例使用可变对象
    int value; Box(int n) { value = n; } // 构造时保存字段值
    public static void main(String[] args) { // 两个变量都在当前方法中
        Box a = new Box(3); // 创建第一个对象
        Box b = a; // 复制引用值，两个变量指向相同对象
        b.value = 8; // 修改共享的对象字段，a.value 也变成 8
        b = new Box(13); // 替换 b 保存的引用，a 不受影响
        b = null; // b 不再指向对象
        System.out.println(a.value); // a 仍可读出 8
    }
}`,
    steps: [
      step(5, '引用相等，只有一个 Box。', { 'a == b': true, 'a.value': 3 }, aliases(3, 'same')),
      step(6, '经由 b 修改，a 读到同一个字段。', { 'a == b': true, 'a.value': 8 }, aliases(8, 'same')),
      step(7, 'b 改为引用新对象。', { 'a == b': false, 'b.value': 13 }, aliases(8, 'new')),
      step(8, '清空变量 b，a 仍有有效引用。', { 'a.value': 8, b: 'null' }, aliases(8, 'none')),
    ],
    conclusion: '赋值会复制引用值，修改字段与重新赋值影响不同。判断两个引用是否指向同一实例直接用 ==。',
    questions: [
      ['Java 对对象参数怎么传递？', '按值复制引用。被调用方可以通过副本修改同一对象，但重新给参数赋值不会改写调用者的变量。'],
      ['equals 和 == 有何不同？', '引用的 == 比较身份。equals 可由类定义内容相等的规则，Object 的默认实现比较身份。'],
    ],
    pitfalls: ['同一个哈希值无法证明两个对象身份相同。', '把一个变量设为 null 不会清空其他指向同一对象的变量。'],
  },
  {
    id: 'reachability', group: 'jvm', title: '可达性分析',
    summary: '给两个互相引用的节点设置唯一外部入口，随后移除入口。用弱引用观察 A，判断成环能否单独保活。',
    reference: { path: 'java/lang/ref/WeakReference.java', symbol: 'WeakReference(T, ReferenceQueue)', line: 69 },
    resource: gcResource,
    source: `import java.lang.ref.*; // 使用弱引用与通知队列
class Cycle { // 两个节点互相连接
    Cycle next; static class Root { Cycle head; } // 节点用 next 相连，入口用 head 保留第一个节点
    public static void main(String[] args) throws Exception { // 由当前帧提供唯一入口
        Root anchor = new Root(); anchor.head = new Cycle(); // 入口指向 A
        anchor.head.next = new Cycle(); anchor.head.next.next = anchor.head; // A → B → A
        var queue = new ReferenceQueue<Cycle>(); // 接收弱引用入队通知
        var weak = new WeakReference<>(anchor.head, queue); // 观察 A，避免额外的强引用
        System.gc(); Reference.reachabilityFence(anchor); // 保证这次请求时入口仍可达
        anchor.head = null; // 切断外部路径，内部环仍在
        System.gc(); System.out.println(queue.remove(200) == weak); // 等待有限时间，记录有没有取到通知
    }
}`,
    steps: [
      step(8, '根经 anchor 可到达 A，随后沿 next 到达 B。', { '可达节点': 2 }, cycle(true)),
      step(9, '第一次请求 GC 时仍有外部根路径。', { '可达节点': 2 }, cycle(true)),
      step(10, '切断入口，A 与 B 均失去从根出发的路径。', { '可达节点': 0 }, cycle(false)),
      step(11, '演示一种结果，收集器清除了 A 的弱引用。', { '弱引用': '已清除' }, cycle(false, true)),
    ],
    conclusion: '可达性分析从根出发，内部循环不能让失去全部根路径的对象继续强可达。本实验只直接监测 A，图中其余关系根据代码推理。',
    questions: [
      ['如果 B 仍被外部列表持有呢？', '列表可达时可沿列表到 B，再由 B 到 A，两个节点都仍然强可达。'],
      ['为何不用 weak.get() 循环检查？', 'get 返回的非空值会暂时形成强引用，可能影响观察。这里主要用 refersTo(null) 与引用队列。'],
    ],
    pitfalls: ['引用环不必然导致内存泄漏。', '没有及时收到队列通知，不能直接推出仍有强引用。'],
  },
  {
    id: 'gc-roots', group: 'jvm', title: 'GC Roots',
    summary: '两条强引用路径先后消失。先猜清空静态字段后目标能否回收，再观察方法返回前后的弱引用与通知队列。',
    reference: { path: 'java/lang/ref/Reference.java', symbol: 'Reference.reachabilityFence', line: 622 },
    resource: '以仍可达的类的静态字段和活动栈帧为例，连线由代码追踪。示例等待一次 200 ms，实际子 JVM 最多分四次各等 50 ms。队列收到的是弱引用对象。',
    source: `import java.lang.ref.*; // 引入 Reference、WeakReference 和 ReferenceQueue
class Roots { // 这个类的定义加载器在整个实验中保持可达
    static Object staticRoot; // 通过已加载类的静态字段保留一条强路径
    static WeakReference<Object> keepLocal(ReferenceQueue<Object> q) { // 提供独立栈帧
        Object local = new Object(); staticRoot = local; // 两条强路径同时指向目标
        var weak = new WeakReference<>(local, q); // 新增弱观察者，不延长强可达性
        staticRoot = null; // 切断静态字段路径
        System.gc(); // 请求 GC，local 仍需保持有效
        Reference.reachabilityFence(local); // 至少在这里之前保持 local 强可达
        return weak; // 方法返回后不再由该帧保留目标
    }
    public static void main(String[] args) throws Exception { var queue = new ReferenceQueue<Object>(); // 准备队列
        var weak = keepLocal(queue); // 取得弱引用，不取出目标本身
        System.gc(); System.out.println(queue.remove(200) == weak); // 有界等待入队通知
        System.out.println(weak.refersTo(null)); // 检查弱引用是否已经清除
    }
}`,
    steps: [
      step(6, '类的静态字段与活动栈帧同时保留目标。弱引用只负责观察。', { strongPaths: 2, weakCleared: false }, roots(true, true)),
      step(7, '移除静态字段路径，仍有 local。', { strongPaths: 1, weakCleared: false }, roots(false, true)),
      step(8, '第一次 GC 请求时，后面的 reachabilityFence 保证 local 强可达。', { strongPaths: 1, weakCleared: false }, roots(false, true)),
      step(13, '辅助方法已经返回，实验中已知的两条强路径都消失。', { strongPaths: 0, weakCleared: false }, roots(false, false)),
      step(14, '演示一种可能的次序，弱引用先被清除。', { strongPaths: 0, weakCleared: true, dequeued: false }, roots(false, false, true)),
      step(14, '随后取到队列通知，不能把这个时点当作物理内存释放时刻。', { strongPaths: 0, weakCleared: true, dequeued: true }, roots(false, false, true, true)),
    ],
    conclusion: '只要仍有一条从根出发的强路径，目标就保持强可达。清除弱引用和把引用加入队列是两件事，实测可能只看到其中一步，也可能在时限内都没有看到。',
    questions: [
      ['根从哪里来？', '常见入口包括活动线程栈中的有效引用、JNI 引用等。静态字段通过仍存活的类及其加载器形成强路径，图中把这段路径简写为静态字段。'],
      ['局部变量没有离开大括号，为什么还需要 reachabilityFence？', '优化可能使不再使用的局部引用提前失去活性。这个 API 为对象的可达性提供明确的下界。'],
      ['如何证明目标已被回收？', '本实验能证实弱引用被清除以及通知被取出。对象存储空间被实际复用的时刻无法由此确定。'],
    ],
    pitfalls: ['不能把局部变量源码作用域等同于对象存活期。', 'System.gc() 可以被忽略，调用返回不保证每个候选对象都完成回收。'],
  },
  {
    id: 'reference-types', group: 'jvm', title: '强、软、弱、虚引用',
    summary: '四个独立目标开始时都有强引用。撤去后三个目标的强引用，再观察不同引用的清除和出队情况。',
    reference: { path: 'java/lang/ref/Reference.java', symbol: 'Reference.refersTo', line: 374 },
    resource: gcResource,
    source: `import java.lang.ref.*; // 引入软、弱、虚引用和队列
class Strengths { // 独立目标能避免引用强度相互干扰
    public static void main(String[] args) throws Exception { // 保留一个强引用作对照
        Object[] owners = {new Object(), new Object(), new Object(), new Object()}; // 初始都强可达
        var queue = new ReferenceQueue<Object>(); // 接收清除后的引用对象
        var soft = new SoftReference<>(owners[1], queue); // 清除时机与内存需求和实现策略有关
        var weak = new WeakReference<>(owners[2], queue); var phantom = new PhantomReference<>(owners[3], queue); // 两个不同目标
        java.util.Arrays.fill(owners, 1, 4, null); // 撤销后三条强引用
        for (int i = 0; i < 3; i++) { // 限定请求和观察次数
            System.gc(); System.out.println(queue.remove(55)); // 超时也属于实验结果
            System.out.println(soft.refersTo(null) + " / " + weak.refersTo(null) + " / " + phantom.refersTo(null)); // 区分引用是否清除
        }
        Reference.reachabilityFence(owners); // 对照组保持强可达
    }
}`,
    steps: [
      step(7, '先建立独立引用对象，此时四个目标仍由数组强持有。', { strong: 4 }, strengths(0)),
      step(8, '只留下第一个目标的强路径，另外三个目标分别由不同强度的引用观察。', { strong: 1 }, strengths(1)),
      step(10, '示例中软引用暂留，弱引用、虚引用收到清除通知。', { '弱引用': '已清除', '虚引用': '已清除' }, strengths(2)),
      step(11, '再假设发生内存压力，软引用也可能被清除。这里只演示一种策略。', { '软引用': '已清除' }, strengths(3)),
    ],
    conclusion: '软、弱、虚引用受不同可达性规则约束。虚引用的 get 始终返回 null，应观察 ReferenceQueue 或 refersTo(null)，不能依据 get 判断何时被清除。',
    questions: [
      ['把软引用当作有容量上限的缓存可靠吗？', '软引用没有精确的淘汰顺序与容量承诺。若业务需要命中率和容量可预测，应显式设计缓存策略。'],
      ['为何必须保留引用对象本身？', '注册队列不保证引用对象在入队前存活。如果引用对象也不可达，就可能无法观察到通知。'],
    ],
    pitfalls: ['几个不同目标的通知次序没有固定保证。', '软引用不保证在每次 GC 后都保留，虚引用也不能用来重新取得目标。'],
  },
]
