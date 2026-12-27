package lab.worker;

import org.openjdk.jol.info.ClassLayout;
import org.openjdk.jol.vm.VM;

import java.lang.ref.*;
import java.util.*;

/** Graphs reflect the links we deliberately create, never a claim to be a heap dump. */
final class JvmObjects {
    record Node(String id, String label, String detail, String role, int column, int row) {}
    record Edge(String from, String to, String kind, String label) {}
    record Region(long offset, long bytes, String label, String kind) {}

    private static void graph(Trace t, String kind, String message, int line, Map<String, ?> vars,
                              List<Node> nodes, List<Edge> edges) {
        t.event(kind, "引用观测", message, line, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "graph", "nodes", nodes, "edges", edges));
    }

    private static int identity(Object value) { return System.identityHashCode(value); }

    private static final class Account {
        int points;
        String name;

        Account(Trace trace) {
            inspect(trace, "defaults", "进入构造器，先读取字段默认值", 5);
            name = "小林";
            inspect(trace, "assign-name", "为引用字段 name 赋值", 6);
            points = 21;
            inspect(trace, "assign-points", "为 int 字段 points 赋值", 7);
        }

        private void inspect(Trace t, String kind, String message, int line) {
            boolean ready = kind.equals("constructed");
            graph(t, kind, message, line,
                    Map.of("points", points, "name", String.valueOf(name), "identityHash", identity(this)),
                    List.of(new Node("owner", ready ? "account" : "this", ready ? "调用者" : "构造器", "root", 0, 0),
                            new Node("object", "Account", "points = " + points, "object", 1, 0),
                            new Node("name", "name", String.valueOf(name), name == null ? "empty" : "object", 2, 0)),
                    name == null ? List.of(new Edge("owner", "object", "strong", "引用"))
                            : List.of(new Edge("owner", "object", "strong", "引用"),
                                      new Edge("object", "name", "strong", "字段")));
        }
    }

    static void construct(Trace t) {
        Account account = new Account(t);
        account.inspect(t, "constructed", "构造器正常返回，局部变量持有对象引用", 10);
    }

    private static final class LayoutSample {
        byte flags = 3;
        int id = 21;
        long stamp = 1;
        Object ref = new Object();
    }

    static void layout(Trace t) {
        // Keep JOL from launching attach helpers or asking for privileges. Warnings are routed
        // by WorkerMain to stderr. Offsets are observed; shallow size and alignment are estimates.
        System.setProperty("jol.skipHotspotSAAttach", "true");
        System.setProperty("jol.skipInstallAttach", "true");
        System.setProperty("jol.skipDynamicAttach", "true");
        var sample = new LayoutSample();
        var measured = ClassLayout.parseInstance(sample);
        int alignment = VM.current().objectAlignment();
        List<Region> regions = new ArrayList<>();
        regions.add(new Region(0, measured.headerSize(), "对象头", "header"));
        long end = measured.headerSize();
        for (var field : measured.fields()) {
            if (field.offset() > end) regions.add(new Region(end, field.offset() - end, "内部空隙", "padding"));
            var type = field.typeClass().replace("java.lang.", "");
            regions.add(new Region(field.offset(), field.size(), type + " " + field.name(), "field"));
            end = field.offset() + field.size();
        }
        if (measured.instanceSize() > end) regions.add(new Region(end, measured.instanceSize() - end, "尾部填充", "padding"));
        for (int i = 0; i < regions.size(); i++) {
            var region = regions.get(i);
            String text = "偏移 " + region.offset + " B · " + region.label + " 占 " + region.bytes + " B";
            t.event("layout-region", "JOL", text, 9,
                    Map.of("headerBytes", measured.headerSize(), "offset", region.offset, "bytes", region.bytes,
                            "alignment", alignment, "shallowBytes", measured.instanceSize(), "padding", measured.getLossesTotal()),
                    Trace.states(Thread.currentThread()),
                    Map.of("type", "layout", "regions", regions, "index", i, "bytes", measured.instanceSize(),
                            "alignment", alignment));
        }
    }

    private static final class Box {
        int value;
        Box(int value) { this.value = value; }
    }

    static void aliases(Trace t) {
        Box a = new Box(3);
        Box b = a;
        aliases(t, a, b, 5, "赋值复制引用，a 与 b 指向同一对象");
        b.value = 8;
        aliases(t, a, b, 6, "通过 b 改字段，a 也能读到新值");
        b = new Box(13);
        aliases(t, a, b, 7, "重新给 b 赋值，两个引用不再相同");
        b = null;
        aliases(t, a, b, 8, "清空 b 不改变 a，也不能断言另一个对象已经回收");
    }

    private static void aliases(Trace t, Box a, Box b, int line, String message) {
        var nodes = new ArrayList<>(List.of(new Node("a", "a", "局部变量", "root", 0, 0),
                new Node("b", "b", b == null ? "null" : "局部变量", b == null ? "empty" : "root", 0, 1),
                new Node("one", "Box A", "value = " + a.value, "object", 1, 0)));
        var edges = new ArrayList<>(List.of(new Edge("a", "one", "strong", "引用")));
        if (b != null) {
            if (a != b) nodes.add(new Node("two", "Box B", "value = " + b.value, "object", 1, 1));
            edges.add(new Edge("b", a == b ? "one" : "two", "strong", "引用"));
        }
        graph(t, "alias", message, line, Map.of("a.value", a.value, "b.value", b == null ? "—" : b.value,
                "a == b", a == b, "identityHash(a)", identity(a), "identityHash(b)", identity(b)), nodes, edges);
    }

    private static final class Link { Link next; }
    private static final class Anchor { Link head; }
    // The collector can clear a reference between two reads. One observation supplies
    // the event text, graph and all scalar values at a given point in the trace.
    private record WeakState(boolean cleared, boolean dequeued) {}
    private record Observer(WeakReference<Object> ref, ReferenceQueue<Object> queue) {
        Observer(Object target) { this(target, new ReferenceQueue<>()); }
        private Observer(Object target, ReferenceQueue<Object> queue) { this(new WeakReference<>(target, queue), queue); }
        WeakState sample(boolean dequeued) { return new WeakState(ref.refersTo(null), dequeued); }
    }

    private static Observer connect(Anchor anchor) {
        var a = new Link();
        var b = new Link();
        a.next = b;
        b.next = a;
        anchor.head = a;
        return new Observer(a);
    }

    static void cycle(Trace t) throws InterruptedException {
        var anchor = new Anchor();
        var observer = connect(anchor);
        cycleFrame(t, true, observer.sample(false), 8, "强引用从 anchor 进入 A，A、B 相互引用");
        System.gc();
        cycleFrame(t, true, observer.sample(false), 9, "请求 GC 时仍保留入口，检查 A 的弱引用");
        Reference.reachabilityFence(anchor);
        anchor.head = null;
        cycleFrame(t, false, observer.sample(false), 10, "切断外部强引用，内部环仍不提供到根的路径");
        WeakState state = tryCollection(observer);
        cycleFrame(t, false, state, 11, state.dequeued() ? "A 的弱引用已出队，环不能单独保活对象"
                : state.cleared() ? "已观测到 A 的弱引用清除，队列通知可能稍后到达" : "本轮尚未观测到 A 的弱引用被清除");
    }

    private static void cycleFrame(Trace t, boolean connected, WeakState state,
                                   int line, String message) {
        boolean cleared = state.cleared(), queued = state.dequeued();
        var edges = new ArrayList<Edge>();
        if (connected) edges.add(new Edge("anchor", "a", "strong", "head"));
        if (!cleared) {
            edges.add(new Edge("a", "b", "strong", "next"));
            edges.add(new Edge("b", "a", "strong", "next"));
        }
        String role = cleared ? "empty" : connected ? "object" : "candidate";
        graph(t, "cycle", message, line, Map.of("connected", connected, "weakCleared", cleared, "dequeued", queued),
                List.of(new Node("anchor", "anchor", connected ? "head → A" : "head = null", "root", 0, 0),
                        new Node("a", "节点 A", cleared ? "弱引用已清除" : connected ? "有根路径" : "无根路径", role, 1, 0),
                        new Node("b", "节点 B", cleared ? "未单独监测" : "next → A", role, 2, 0)), edges);
    }

    private static WeakState tryCollection(Observer observer) throws InterruptedException {
        // System.gc is a request. Lack of an enqueue signal is a valid result, not a failure.
        for (int i = 0; i < 4; i++) {
            System.gc();
            if (observer.queue.remove(50) == observer.ref) return observer.sample(true);
        }
        return observer.sample(false);
    }

    private static Object staticRoot;

    static void roots(Trace t) throws InterruptedException {
        try {
            var observer = keepLocal(t);
            rootFrame(t, observer.sample(false), false, 13, "辅助方法已返回，实验代码中只保留弱引用观察者");
            WeakState state = tryCollection(observer);
            rootFrame(t, state, false, 14, state.dequeued() ? "观察到弱引用入队并取出，目标的弱引用已被清除"
                    : state.cleared() ? "观察到弱引用已清除，尚未取到队列通知" : "本次等待内未观测到清除，不推定已回收");
        } finally {
            staticRoot = null;
        }
    }

    private static Observer keepLocal(Trace t) {
        Object local = new Object();
        staticRoot = local;
        var observer = new Observer(local);
        rootFrame(t, observer.sample(false), true, 6, "静态字段与当前活动栈帧的局部变量同时持有目标");
        staticRoot = null;
        rootFrame(t, observer.sample(false), true, 7, "静态字段置空，局部变量的强引用仍存在");
        System.gc();
        rootFrame(t, observer.sample(false), true, 8, "请求 GC 后检查弱引用，reachabilityFence 保持 local 到下一个观测点");
        Reference.reachabilityFence(local);
        return observer;
    }

    private static void rootFrame(Trace t, WeakState state, boolean local, int line, String message) {
        boolean field = staticRoot != null;
        boolean cleared = state.cleared(), queued = state.dequeued();
        boolean reachable = field || local;
        var nodes = List.of(
                new Node("static", "静态字段", field ? "staticRoot" : "null", field ? "root" : "empty", 0, 0),
                new Node("local", "活动栈帧", local ? "local" : "已返回", local ? "root" : "empty", 0, 1),
                new Node("payload", "目标对象", cleared ? "弱引用已清除" : reachable ? "有强路径" : "无已知强路径",
                        cleared ? "empty" : reachable ? "object" : "candidate", 1, 0),
                new Node("weak", "弱引用", cleared ? "已清除" : "仍指向目标", "weak", 1, 1),
                new Node("queue", "引用队列", queued ? "已取到通知" : "尚未取到", queued ? "object" : "empty", 2, 1));
        var edges = new ArrayList<Edge>();
        if (field) edges.add(new Edge("static", "payload", "strong", "强"));
        if (local) edges.add(new Edge("local", "payload", "strong", "强"));
        if (!cleared) edges.add(new Edge("weak", "payload", "weak", "弱"));
        if (queued) edges.add(new Edge("weak", "queue", "queue", "入队"));
        graph(t, "gc-root", message, line,
                Map.of("staticRoot", field, "local", local, "strongPaths", (field ? 1 : 0) + (local ? 1 : 0),
                        "weakCleared", cleared, "dequeued", queued), nodes, edges);
    }

    static void strengths(Trace t) throws InterruptedException {
        Object[] owners = {new Object(), new Object(), new Object(), new Object()};
        var queue = new ReferenceQueue<>();
        List<Reference<Object>> refs = List.of(new SoftReference<>(owners[1], queue),
                new WeakReference<>(owners[2], queue), new PhantomReference<>(owners[3], queue));
        Set<Reference<?>> dequeued = new HashSet<>();
        strengthFrame(t, owners, refs, dequeued, 7, "分别使用四个目标，初始都由 owners 数组强持有");
        Arrays.fill(owners, 1, owners.length, null);
        strengthFrame(t, owners, refs, dequeued, 8, "撤走后三个强引用，保留各自的引用对象");
        for (int i = 0; i < 3; i++) {
            System.gc();
            var next = queue.remove(55);
            while (next != null) {
                dequeued.add(next);
                next = queue.poll();
            }
            strengthFrame(t, owners, refs, dequeued, 10, "第 " + (i + 1) + " 次请求 GC，按实际清除和出队情况更新");
        }
        Reference.reachabilityFence(owners);
        Reference.reachabilityFence(refs);
    }

    private static void strengthFrame(Trace t, Object[] owners, List<Reference<Object>> refs,
                                      Set<Reference<?>> dequeued, int line, String message) {
        String[] labels = {"强引用", "软引用", "弱引用", "虚引用"};
        String[] kinds = {"strong", "soft", "weak", "phantom"};
        var nodes = new ArrayList<Node>();
        var edges = new ArrayList<Edge>();
        var vars = new LinkedHashMap<String, Object>();
        for (int i = 0; i < 4; i++) {
            boolean held = owners[i] != null;
            boolean cleared = i > 0 && refs.get(i - 1).refersTo(null);
            boolean queued = i > 0 && dequeued.contains(refs.get(i - 1));
            String status = held ? "强可达" : queued ? "已取到通知" : cleared ? "已清除" : "暂未清除";
            vars.put(labels[i], status);
            nodes.add(new Node("r" + i, labels[i], i == 3 ? "get() 恒为 null" : kinds[i],
                    i == 0 ? "root" : "weak", 0, i));
            nodes.add(new Node("t" + i, "目标 " + (i + 1), status, cleared ? "empty" : held ? "object" : "candidate", 1, i));
            if (!cleared) edges.add(new Edge("r" + i, "t" + i, kinds[i], labels[i]));
        }
        vars.put("dequeued", dequeued.size());
        vars.put("phantom.get()", String.valueOf(refs.get(2).get()));
        graph(t, "reference-strength", message, line, vars, nodes, edges);
    }
}
