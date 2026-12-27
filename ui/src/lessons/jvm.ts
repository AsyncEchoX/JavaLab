import type { Lesson, Variables } from '../types'
import { jvms, stage, step, type Step } from './jvmModel'
import { objectLessons } from './jvmObjects'
import { memoryLessons } from './jvmMemory'

function operands(line: number, message: string, instruction: string, locals: Variables, stack: number[], calls = ['run']): Step {
  return step(line, message, { ...locals, '栈高': stack.length, '调用深度': calls.length }, {
    type: 'operands', instruction, locals, stack, calls,
  })
}

function sumFrame(line: number, message: string, values: number[], vars: Variables = {}): Step {
  return step(line, message, { depth: values.length, ...vars }, {
    type: 'stack', source: '递归教学模型', frames: values.map(n => ({ method: 'sum', n })),
  })
}

const compile = ['源码', '编译', '加载', '调用', '返回']
const loading = ['字节流', '加载', '链接请求', '初始化', '复用']
const loaders = ['自定义', '应用', '平台', '引导']
const areas = ['共享内存', '栈与堆', '释放引用', 'GC 请求']
const modelResource = '子 JVM 使用 javac 和 javap 生成真实结果。逐条执行为教学模型，不读取运行中方法的操作数栈。'

export const jvmLessons: Lesson[] = [
  {
    id: 'java-run', group: 'jvm', title: 'Java 编译与运行',
    summary: '把一段固定的 Java 源码编译到内存，加载类并实际调用 run。观察 class 文件版本与返回值。',
    reference: {
      path: 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/jdk.compiler/share/classes/com/sun/tools/javac/main/JavaCompiler.java#L909',
      symbol: 'JavaCompiler.compile',
    },
    source: `public class HelloLab { // 编译单元中的类，编译后得到 HelloLab.class
    public static int run() { // 平台通过反射调用这个静态方法，无需先创建对象
        int n = 21; // 在当前方法中引入一个 int 局部变量
        return n * 2; // 计算 42，把 int 结果返回给调用者
    }
}`,
    steps: [
      step(1, '编译器读取类声明，检查语法与类型。', { '输入': 'HelloLab.java' }, stage(compile, 0, 'HelloLab.java')),
      step(1, '面向 Java 21 生成 class 文件，主版本号为 65。', { major: 65 }, stage(compile, 1, 'HelloLab.class')),
      step(1, '加载器根据字节定义类，得到 Class 对象。', { '类名': 'HelloLab' }, stage(compile, 2, 'Class<HelloLab>')),
      step(3, '调用 run，将 21 写入局部变量。', { n: 21 }, stage(compile, 3, 'n = 21')),
      step(4, '乘法完成，结果返回到平台。', { result: 42 }, stage(compile, 4, 'return 42')),
    ],
    conclusion: '源码、class 文件和已加载的类属于不同阶段。这里由平台调用静态 run，命令行 java HelloLab 则需要合适的启动入口。',
    questions: [
      ['为什么没有 main 也能运行？', 'main 是常规命令行启动入口。平台已经有自己的主程序，可以通过反射调用公开的静态方法。'],
      ['主版本号 65 能证明用的是哪个补丁版吗？', '不能。65 表示 Java 21 的 class 文件格式，具体发行版和补丁号要看实验环境记录。'],
    ],
    pitfalls: ['编译成功后仍可能出现链接或运行时异常。', '这里只加载内置源码，用户在字节码实验中输入的类不会被加载。'],
  },
  {
    id: 'bytecode', group: 'jvm', title: '字节码执行',
    summary: '编译任意完整 Java 类，查看 javap 原文、局部变量表和整数指令推演。试着把 a 改成 6，预测 twice 的输入。',
    reference: jvms('4.7.3', 'Code 属性'),
    resource: '源码限 16 KiB，优先从 static run() 推演，其次为 main(String[])。仅编译和反汇编，不加载用户类。模型限 240 步、16 层和每帧各 32 个槽。',
    source: `class BytecodeDemo { // 用同一个类容纳入口和辅助方法
    static int twice(int x) { // 调用时，参数 x 从槽 0 开始
        return x * 2; // 取 x、压入 2、执行 imul、返回结果
    }
    static int run() { // 教学模型优先从无参静态 run 开始
        int a = 3; // 把常量 3 写入第一个局部变量槽
        int b = 4; // 把 4 写入第二个槽
        int sum = a + b; // 先压入两个值，iadd 后将和保存到槽 2
        return twice(sum); // invokestatic 建立新帧，取回返回值后结束
    }
    public static void main(String[] args) { // 普通 Java 启动时使用此入口
        System.out.println(run()); // 在常规 JVM 中会打印 14
    }
}`,
    steps: [
      operands(6, '把常量 3 存到槽 0。', 'istore_0', { a: 3 }, []),
      operands(7, '槽 1 记录第二个操作数。', 'istore_1', { a: 3, b: 4 }, []),
      operands(8, '两个加载指令把加数复制到操作数栈。', 'iload_0 · iload_1', { a: 3, b: 4 }, [3, 4]),
      operands(8, 'iadd 消耗两个整数，压回 7。', 'iadd', { a: 3, b: 4 }, [7]),
      operands(9, '调用 twice 时，从调用者操作数栈转移实参。', 'invokestatic twice', { x: 7 }, [], ['run', 'twice']),
      operands(3, '在被调用方法内执行乘法。', 'imul', { x: 7 }, [14], ['run', 'twice']),
      operands(9, 'twice 返回 14，调用者恢复执行。', 'ireturn', { a: 3, b: 4, sum: 7 }, [14]),
    ],
    conclusion: 'javap 来自真实 class 文件。单步视图根据字节码推演，支持 int 运算、分支、循环和部分同类静态调用。遇到未支持指令会停下并保留反汇编。',
    questions: [
      ['为什么有时看不到 LocalVariableTable？', '它是可选调试属性。本实验指定 -g，但没有局部变量的方法可能没有表项。'],
      ['一行源码是否只对应一条指令？', '一行表达式可能生成多条指令，常量折叠也会使多项运算合并。通过 LineNumberTable 对照即可。'],
      ['怎样判断一条指令的偏移？', 'BCI 是它相对方法 Code 数组开头的字节偏移。变长操作数、跳转和 switch 会让相邻偏移不连续。'],
    ],
    pitfalls: ['模型跳过类初始化与外部调用，不能用它确认任意程序的输出。', '局部变量的名称和作用范围来自调试表，表本身不保存运行时值。'],
  },
  {
    id: 'class-loading', group: 'jvm', title: '类加载与初始化',
    summary: '先加载而不初始化，再请求链接与两次初始化。留意静态块的实际执行次数。',
    reference: jvms('5.5', '初始化'),
    source: `class InitDemo extends ClassLoader { // 继承加载器以暴露 resolveClass 调用点
    static int count; // 计数器属于外层类，读它不会主动初始化 Marker
    static class Marker { static { count++; } } // 静态块只在内层类初始化时执行
    public static void main(String[] args) throws Exception { // 主程序先初始化外层类
        var loader = new InitDemo(); // 默认父加载器可以找到 Marker
        var type = Class.forName("InitDemo$Marker", false, loader); // 加载并取得 Class，暂不初始化
        loader.resolveClass(type); // 请求链接，已经链接时不会重复处理
        Class.forName(type.getName(), true, loader); // 显式请求初始化
        Class.forName(type.getName(), true, loader); // 再次请求同一已初始化的类
        System.out.println(count); // 成功初始化时观察到 1
    }
}`,
    steps: [
      step(5, '为本次演示准备一个加载器。', { count: 0 }, stage(loading, 0, 'Marker.class')),
      step(6, '取得 Class，此时不主动初始化。', { count: 0 }, stage(loading, 1, 'initialize = false')),
      step(7, '请求链接，暂时不执行静态块。', { count: 0 }, stage(loading, 2, 'resolveClass')),
      step(8, '首次初始化执行静态块。', { count: 1 }, stage(loading, 3, '<clinit>')),
      step(9, '再次请求同一个类，计数保持不变。', { count: 1 }, stage(loading, 4, 'count = 1')),
    ],
    conclusion: '加载、链接与初始化可以分开触发。真实实验在专用加载器里通过静态块回调计数，只能确认请求时刻和回调次数，无法由此定位所有符号的解析时刻。',
    questions: [
      ['链接包括哪些活动？', '验证检查约束，准备建立静态字段等结构，解析把符号引用转换为可直接使用的引用。解析可以延后。'],
      ['并发首次使用会怎样？', 'JVM 按类的初始化协议协调线程。一个线程执行初始化，其他需要该初始化结果的线程通常等待其完成。'],
    ],
    pitfalls: ['取得 Class 对象并不总会执行静态块。', '初始化曾失败的类有专门的错误状态，不能套用成功后的复用逻辑。'],
  },
  {
    id: 'delegation', group: 'jvm', title: '双亲委派',
    summary: '请求五次加载，核对定义加载器和子加载器 findClass 命中数。最后两次请求同一个自定义类。',
    reference: { path: 'java/lang/ClassLoader.java', line: 570, symbol: 'ClassLoader.loadClass(String, boolean)' },
    source: `class DelegateDemo extends ClassLoader { // 子加载器保留默认的先委派策略
    DelegateDemo() { super(new ClassLoader() { // 示例父加载器只排除一个类
        protected Class<?> loadClass(String n, boolean r) throws ClassNotFoundException { // 接收委派
            if (n.equals("LocalLesson")) throw new ClassNotFoundException(n); // 让子加载器有机会定义它
            return super.loadClass(n, r); // 其他请求继续走默认流程
        }
    }); } // 完成仅对示例类回退的父加载器设置
    public static void main(String[] args) throws Exception { var loader = new DelegateDemo(); // 发起请求
        System.out.println(loader.loadClass("java.lang.String").getClassLoader()); // 引导加载器显示为 null
        System.out.println(loader.loadClass("java.sql.Driver").getClassLoader()); // 平台类加载器
        System.out.println(loader.loadClass("DelegateDemo").getClassLoader()); // 应用类加载器
        System.out.println(loader.loadClass("LocalLesson").getClassLoader()); // 进入自定义 findClass
        System.out.println(loader.loadClass("LocalLesson").getClassLoader()); // 复用已经定义的类
    }
    protected Class<?> findClass(String name) throws ClassNotFoundException { // 父加载器查找失败后调用
        if (!name.equals("LocalLesson")) throw new ClassNotFoundException(name); // 仅处理内置示例类
        try (var in = DelegateDemo.class.getResourceAsStream("/LocalLesson.class")) { // 读取同目录编译结果
            if (in == null) throw new ClassNotFoundException(name); // 确认文件存在
            byte[] bytes = in.readAllBytes(); // 获取 class 字节
            return defineClass(name, bytes, 0, bytes.length); // 由当前加载器定义新类型
        } catch (java.io.IOException e) { throw new ClassNotFoundException(name, e); } // 保留失败原因
    }
}
class LocalLesson {} // 仅用于演示子加载器的定义路径`,
    steps: [
      step(9, '请求 String，观察引导加载器的表示方式。', { '定义': 'bootstrap' }, stage(loaders, 3, 'String')),
      step(10, '请求平台模块中的 java.sql.Driver。', { '定义': 'platform' }, stage(loaders, 2, 'Driver')),
      step(11, '请求应用类路径中的示例类。', { '定义': 'app' }, stage(loaders, 1, 'DelegateDemo')),
      step(12, '父加载器找不到 LocalLesson，子加载器定义它。', { findCalls: 1 }, stage(loaders, 0, 'LocalLesson')),
      step(13, '再次请求，直接命中已加载类。', { findCalls: 1 }, stage(loaders, 0, '已加载')),
    ],
    conclusion: '默认 ClassLoader.loadClass 先检查已加载类，再委派，最后才尝试自己的 findClass。实测用内存中的 LocalLesson.class 触发相同的回退路径。',
    questions: [
      ['相同全限定名一定是同一个类型吗？', '类型身份还依赖定义它的类加载器。不同加载器可以分别定义同名类型。'],
      ['委派策略可以改变吗？', '自定义加载器可以覆盖 loadClass，但仍要遵守类型安全与平台包限制，常规扩展优先实现 findClass。'],
    ],
    pitfalls: ['发起请求的加载器与定义类的加载器可以不同。', 'getClassLoader() 返回 null 是引导加载器的常见表示，不意味着类未加载。'],
  },
  {
    id: 'runtime-areas', group: 'jvm', title: '运行时数据区',
    summary: '分批保留 12 个数组，再释放引用。比较堆已用、堆已提交、非堆和内存池，辨认哪些区域不能直接从图中读出。',
    reference: jvms('2.5', '运行时数据区'),
    source: `import java.lang.management.ManagementFactory; // 获取 JVM 管理接口
class Areas { // 所有分配都在实验子 JVM 完成
    public static void main(String[] args) { // 当前线程拥有自己的调用栈
        var bean = ManagementFactory.getMemoryMXBean(); // 获取堆和非堆的统计接口
        byte[][] keep = new byte[12][]; // 这个数组保存 12 个引用
        for (int i = 0; i < keep.length; i++) { // 有界地增加堆载荷
            keep[i] = new byte[384 * 1024]; // 每次强持有 384 KiB 载荷
            System.out.println(bean.getHeapMemoryUsage()); // 显示 used、committed、max 等值
        }
        java.util.Arrays.fill(keep, null); System.gc(); // 撤下强引用，再请求一次回收
        System.out.println(bean.getNonHeapMemoryUsage()); // 非堆统计也可以读取
    }
}`,
    steps: [
      step(4, '堆和方法区在线程间共享，线程各自维护程序计数器与 JVM 栈。', { '作用域': '共享与线程私有' }, stage(areas, 0, '堆 · 方法区')),
      step(5, '局部变量 keep 存引用，数组对象放在堆的抽象模型中。', { '引用槽数': 12 }, stage(areas, 1, 'keep → byte[][]')),
      step(7, '全部分配后，数组载荷合计 4.5 MiB，不计对象头等开销。', { '载荷 KiB': 4608 }, stage(areas, 1, '12 × 384 KiB')),
      step(10, '清空槽中的引用，内部数组不再经 keep 可达。', { '持有载荷 KiB': 0 }, stage(areas, 2, 'keep[i] = null')),
      step(10, '显式请求 GC，何时回收由虚拟机决定。', { '回收': '请求' }, stage(areas, 3, 'System.gc()')),
    ],
    conclusion: 'used 表示当前已用量，committed 是已提交给 JVM 的容量。MemoryMXBean 的非堆指标只覆盖部分实现区域，无法据此还原全部线程栈和进程内存。',
    questions: [
      ['方法区和元空间是什么关系？', '方法区是 JVM 规范定义的逻辑区域。HotSpot 把许多类元数据保存在元空间，两者的统计边界并不完全重合。'],
      ['为什么 used 增量不等于数组长度总和？', '数组头、对齐、采样粒度、并发发生的 GC 与其他分配都会影响读数。'],
    ],
    pitfalls: ['线程栈大小不能通过非堆总数相减得到。', '已用量下降后，已提交容量不一定同步归还操作系统。'],
  },
  {
    id: 'jvm-stack', group: 'jvm', title: '虚拟机栈',
    summary: '从 sum(4) 一层层调用到 sum(1)。单步跟踪栈顶的 n，预测下一次返回交给谁，再看实测帧数如何下降。',
    reference: { path: 'java/lang/StackWalker.java', symbol: 'StackWalker.walk', line: 577 },
    resource: '真实模式只筛选 sum 帧。帧、方法与字节码偏移来自 StackWalker，参数 n 和返回值由显式埋点记录。',
    source: `class CallStack { // 同一段方法代码可同时对应多层调用
    static int sum(int n) { // 每次进入都在新栈帧中接收自己的 n
        if (n == 1) return 1; // 基例不再调用下一层，先返回 1
        int partial = sum(n - 1); // 调用者暂停，等下层返回后写入 partial
        return n + partial; // 加上当前 n，再把结果交给上一层
    }
    public static void main(String[] args) { // 这个调用者不计入实验筛选的 sum 帧
        System.out.println(sum(4)); // 发起首层调用，最终得到 10
    }
}`,
    steps: [
      sumFrame(2, 'main 调用 sum(4)，栈顶是第一层。', [4], { n: 4 }),
      sumFrame(4, 'sum(4) 等待子调用，栈顶变成 sum(3)。', [3, 4], { n: 3 }),
      sumFrame(4, '保留上两层参数，创建 sum(2) 的帧。', [2, 3, 4], { n: 2 }),
      sumFrame(3, '到达基例，当前四层调用同时存在。', [1, 2, 3, 4], { result: 1 }),
      sumFrame(5, 'sum(1) 已返回，sum(2) 加上 1。', [2, 3, 4], { n: 2, partial: 1, result: 3 }),
      sumFrame(5, 'sum(3) 得到 3，计算 3 + 3。', [3, 4], { n: 3, partial: 3, result: 6 }),
      sumFrame(5, 'sum(4) 得到 6，计算 4 + 6。', [4], { n: 4, partial: 6, result: 10 }),
      sumFrame(8, '调用结束，main 收到结果，筛选出的 sum 帧归零。', [], { result: 10 }),
    ],
    conclusion: '最后进入的方法最先返回。StackWalker 给出调用栈的逻辑视图，实测 BCI 对应含采样代码的子 JVM 方法，无法用于推算物理地址或栈帧字节数。',
    questions: [
      ['为什么同名变量 n 没有互相覆盖？', '每次方法调用创建独立帧，各帧有自己的局部变量表。调用者保留参数，等待子调用返回。'],
      ['栈深度为零是否说明线程结束？', '本图只计入 sum 栈帧。main、实验框架和 JVM 内部调用可能还在运行。'],
      ['Java 会保证尾递归优化吗？', '没有通用保证。输入规模较大时，显式循环或自管数据结构更容易控制空间上限。'],
    ],
    pitfalls: ['栈帧退出时，仍可通过其他路径访问的堆对象不会因此消失。', '优化和内联会影响实际机器栈布局，不能把示意图当作内存转储。'],
  },
  {
    id: 'stack-frame', group: 'jvm', title: '栈帧',
    summary: '从 run 进入 plus，观察参数进入局部变量表、操作数栈从空开始，以及返回值如何交回调用者。',
    reference: jvms('2.6', '栈帧'), resource: modelResource,
    source: `class FrameDemo { // 同一个类里的两个静态方法
    static int plus(int a, int b) { // 两个参数依次占用槽 0、1
        int answer = a + b; // 取出参数相加，再写入局部槽 2
        return answer; // 用 ireturn 结束当前帧
    }
    static int run() { // 模型从这里创建入口帧
        int base = 5; // 调用者自己的槽 0
        return plus(base, 2); // 传递两个实参并接收结果
    }
}`,
    steps: [
      operands(7, 'run 保存局部值，操作数栈为空。', 'istore_0', { base: 5 }, []),
      operands(8, '把实参依次压入调用者的栈。', 'iload_0 · iconst_2', { base: 5 }, [5, 2]),
      operands(2, '建立 plus 帧，参数写入新帧的局部变量表。', 'invokestatic plus', { a: 5, b: 2 }, [], ['run', 'plus']),
      operands(3, '相加后写入 answer。', 'iadd · istore_2', { a: 5, b: 2, answer: 7 }, [], ['run', 'plus']),
      operands(4, 'plus 返回后，run 原有的 base 仍为 5。', 'ireturn', { base: 5 }, [7]),
    ],
    conclusion: '一帧包含局部变量表、操作数栈和到当前类运行时常量池的引用等信息。两个方法的槽 0 可以表示完全不同的变量。',
    questions: [
      ['max_stack 表示什么？', 'Code 属性为该方法规定的最大操作数栈深度，以 JVM 规定的计算单位计数。'],
      ['异常退出与正常返回有何差别？', '正常返回可以向调用者传值。未被当前方法捕获的异常使该帧异常结束，继续沿调用链查找处理器。'],
    ],
    pitfalls: ['操作数栈和 JVM 调用栈是两个层次。', '栈帧视图不能据此换算为固定数量的原生字节。'],
  },
  {
    id: 'locals', group: 'jvm', title: '局部变量表',
    summary: '观察两个互不重叠的代码块。比较 first 和 second 的槽号，再核对调试表中的起始、结束偏移。',
    reference: jvms('2.6.1', '局部变量'), resource: modelResource,
    source: `class Slots { // 观察作用范围和局部变量槽
    static int run() { // 静态方法没有隐含的 this 参数
        int total = 0; // 长时间有效的局部变量通常放在槽 0
        { // 第一个局部作用域
            int first = 4; // 示例编译器将 first 放在槽 1
            total += first; // 第一次累加得到 4
        }
        { // first 已经离开作用域
            int second = 7; // second 可以复用先前的槽 1
            total += second; // 第二次累加得到 11
        }
        return total; // 读取槽 0 并返回
    }
}`,
    steps: [
      operands(3, '写入初值，当前只有 total。', 'istore_0', { '0 · total': 0 }, []),
      operands(5, '进入第一段作用域，写入 first。', 'istore_1', { '0 · total': 0, '1 · first': 4 }, []),
      operands(6, '读取 first，更新 total。', 'iadd · istore_0', { '0 · total': 4, '1 · first': 4 }, []),
      operands(9, '进入第二段作用域，同一槽号出现新的名字。', 'istore_1', { '0 · total': 4, '1 · second': 7 }, []),
      operands(12, '两个作用域都已结束，返回累计值。', 'iload_0', { '0 · total': 11 }, [11]),
    ],
    conclusion: '槽号只在特定帧和特定范围内有意义。用 LocalVariableTable 的 [start, start + length) 判断名字是否有效，不能只读 Slot 一列。',
    questions: [
      ['实例方法的槽 0 通常是什么？', '实例方法调用时槽 0 保存 this，显式参数从后续槽开始。静态方法的首个参数可以从槽 0 开始。'],
      ['long 和 double 占几个局部槽？', '各占两个连续槽，按起始索引寻址，不要求起始槽号为偶数。'],
    ],
    pitfalls: ['编译器可以选择其他合法的槽分配方式。', '离开源码作用域后旧比特可能还在，旧变量名却已经不再有效。'],
  },
  {
    id: 'operand-stack', group: 'jvm', title: '操作数栈',
    summary: '拆开 (a + b) × (a − b)。在 isub 前暂停，观察栈顶与次栈顶，核对减数和被减数的顺序。',
    reference: jvms('2.6.2', '操作数栈'), resource: modelResource,
    source: `class Operand { // 采用非常量局部变量，便于看到加载指令
    static int run() { // 入口方法
        int a = 7; // 写入第一个槽
        int b = 3; // 写入第二个槽
        return (a + b) * (a - b); // 先算和，再算差，最后乘起来
    }
}`,
    steps: [
      operands(5, '依次读取 a 与 b。', 'iload_0 · iload_1', { a: 7, b: 3 }, [7, 3]),
      operands(5, '相加得到 10，暂时留在栈中。', 'iadd', { a: 7, b: 3 }, [10]),
      operands(5, '再次读取 a 和 b，栈深达到 3。', 'iload_0 · iload_1', { a: 7, b: 3 }, [10, 7, 3]),
      operands(5, '先弹出 3，再弹出 7，计算 7 − 3。', 'isub', { a: 7, b: 3 }, [10, 4]),
      operands(5, '结果相乘，栈上只剩 40。', 'imul', { a: 7, b: 3 }, [40]),
    ],
    conclusion: '栈式指令以约定的弹出顺序处理操作数。isub 对 value1、value2 计算 value1 − value2，其中 value2 最靠近栈顶。',
    questions: [
      ['为什么这里需要三个栈单位？', '计算右子表达式时左侧结果仍需保留，它和右侧两个操作数同时存在。'],
      ['JIT 必须逐条执行这些压栈指令吗？', '无需逐条保留，只需满足程序的可观察语义。机器码可以使用寄存器或消除中间值。'],
    ],
    pitfalls: ['不能把最先弹出的整数当成被减数。', '源码中的常量表达式可能在编译期直接折叠。'],
  },
  {
    id: 'method-call', group: 'jvm', title: '方法调用与返回',
    summary: '计算 3² + 4²。重点观察第二次调用 square 时，第一次调用得到的 9 暂存在哪里。',
    reference: jvms('2.6.4', '正常方法调用完成'), resource: modelResource,
    source: `class Calls { // 调用链 run → addSquares → square
    static int square(int x) { // 新帧通过槽 0 接收参数
        return x * x; // 乘法后返回一个整数
    }
    static int addSquares(int x, int y) { // 分别接收 3 和 4
        return square(x) + square(y); // 保留左边结果，再算右边
    }
    static int run() { // 推演入口
        return addSquares(3, 4); // 返回 25
    }
}`,
    steps: [
      operands(9, '准备两个整型实参。', 'iconst_3 · iconst_4', {}, [3, 4]),
      operands(5, '创建 addSquares 的帧。', 'invokestatic addSquares', { x: 3, y: 4 }, [], ['run', 'addSquares']),
      operands(3, '第一次调用 square，参数为 3。', 'imul', { x: 3 }, [9], ['run', 'addSquares', 'square']),
      operands(6, '第一次返回值留在调用者栈上，准备传第二个参数。', 'iload_1', { x: 3, y: 4 }, [9, 4], ['run', 'addSquares']),
      operands(6, '第二次返回值压在 9 的上方。', 'ireturn', { x: 3, y: 4 }, [9, 16], ['run', 'addSquares']),
      operands(9, '加法结果 25 返回给 run。', 'ireturn', {}, [25]),
    ],
    conclusion: '调用会消耗实参，调用者暂停时其他中间值保留在其帧中。正常返回时，非 void 结果传回调用者操作数栈。',
    questions: [
      ['为什么用 invokestatic？', '示例目标是静态方法，不依赖接收对象做运行时分派。'],
      ['为何第一次结果不会被第二次调用覆盖？', '第二次调用有独立帧，只取走需要的参数。先前返回的 9 仍留在 addSquares 的帧中。'],
    ],
    pitfalls: ['返回值不会自动写进调用者的某个局部槽，还需要存储指令。', '静态调用仍可能触发目标类的初始化。'],
  },
  ...objectLessons,
  ...memoryLessons,
]
