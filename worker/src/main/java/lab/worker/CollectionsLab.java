package lab.worker;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.TreeMap;

import static lab.worker.CollectionSnapshots.*;

/** Fixed, bounded workloads. Every frame is taken after a real Java collection operation. */
public final class CollectionsLab {
    private final Trace trace;

    private CollectionsLab(Trace trace) {
        this.trace = trace;
    }

    public static void run(String id, Map<String, Object> options, Trace trace) throws Exception {
        CollectionsLab lab = new CollectionsLab(trace);
        switch (id) {
            case "arraylist" -> lab.arrayList(option(options, "count", 1, 24, 16));
            case "linkedlist" -> lab.linkedList(option(options, "index", 0, 3, 1));
            case "hashmap" -> CollectionHashLab.position(trace,
                    option(options, "hash", Integer.MIN_VALUE, Integer.MAX_VALUE, 65541),
                    option(options, "capacity", 1, 64, 16));
            case "hashmap-collision" -> CollectionHashLab.collision(trace, option(options, "count", 2, 8, 4));
            case "hashmap-resize" -> CollectionHashLab.resize(trace, option(options, "capacity", 4, 16, 8));
            case "hashmap-tree" -> CollectionHashLab.treeify(trace, option(options, "capacity", 16, 64, 64),
                    option(options, "descending", 0, 1, 1) == 1);
            case "linkedhashmap" -> lab.accessOrder(option(options, "index", 0, 3, 1));
            case "lru" -> lab.lru(option(options, "limit", 1, 5, 3));
            case "concurrenthashmap" -> CollectionHashLab.concurrent(trace, option(options, "count", 2, 16, 4));
            case "priorityqueue" -> lab.heap(option(options, "value", -99, 99, 2));
            case "treemap" -> lab.redBlackTree(option(options, "key", 0, 99, 7));
            case "arraydeque" -> lab.deque(option(options, "count", 1, 4, 3));
            default -> throw new IllegalArgumentException("未知集合实验 " + id);
        }
    }

    private static int option(Map<String, Object> options, String key, int min, int max, int fallback) {
        Object input = options.getOrDefault(key, fallback);
        if (input instanceof Integer || input instanceof Long) {
            long n = ((Number) input).longValue();
            if (n >= min && n <= max) return (int) n;
        }
        throw new IllegalArgumentException(key + " 需要 " + min + " 到 " + max + " 之间的整数");
    }

    static void emit(Trace t, String kind, String message, int line, Map<String, ?> vars, Object view) {
        Thread current = Thread.currentThread();
        t.event(kind, current.getName(), message, line, vars, Trace.states(current), view);
    }

    private void arrayList(int count) {
        ArrayList<Integer> list = new ArrayList<>();
        ArrayView view = array("array", "new ArrayList<>()", list, List.of());
        emit(trace, "create", "无参构造使用共享空数组，第一次追加才分配空间。", 5,
                Map.of("size", list.size(), "capacity", view.slots().size(), "count", count), view);
        for (int i = 1; i <= count; i++) {
            int before = view.slots().size();
            list.add(i);
            view = array("array", "add(" + i + ")", list, List.of());
            int after = view.slots().size();
            String kind = after == before ? "append" : "grow";
            String message = after == before ? "将 " + i + " 写入下标 " + (list.size() - 1) + "，长度仍为 " + after + "。"
                    : "写入第 " + i + " 个元素，底层数组长度由 " + before + " 增至 " + after + "。";
            emit(trace, kind, message, 7, Map.of("size", list.size(), "capacity", after, "oldCapacity", before,
                    "spare", after - list.size(), "i", i), view);
        }
        int removed = list.removeLast();
        view = array("array", "removeLast()", list, List.of());
        emit(trace, "remove", "移除末尾的 " + removed + " 并清空该槽，数组长度保持不变。", 9,
                Map.of("size", list.size(), "capacity", view.slots().size(), "removed", removed), view);
        list.trimToSize();
        view = array("array", "trimToSize()", list, List.of());
        emit(trace, "trim", "显式收缩后，底层数组只保留 " + list.size() + " 个槽。", 10,
                Map.of("size", list.size(), "capacity", view.slots().size()), view);
    }

    private void linkedList(int index) {
        LinkedList<String> list = new LinkedList<>(List.of("A", "B", "C"));
        linkFrame("create", "先看首尾节点以及每个节点的前后指针。", 5,
                links("new LinkedList<>(…)", list, "", ""));
        list.add(index, "X");
        linkFrame("insert", index == 3 ? "插入下标等于原长度，X 直接接到尾端。"
                : "先定位原下标 " + index + " 的节点，再把 X 接到它的前面。", 6,
                links("add(" + index + ", \"X\")", list, "X", ""));
        list.remove("B");
        linkFrame("unlink", "按值找到 B 后摘链，检查原相邻节点如何重新相连。", 7,
                links("remove(\"B\")", list, "", "B"));
        list.addFirst("H");
        linkFrame("insert", "H 成为新头节点，其 prev 为空。", 8, links("addFirst(\"H\")", list, "H", ""));
        String tail = list.removeLast();
        linkFrame("unlink", "移除尾节点 " + tail + "，新尾节点的 next 为空。", 9,
                links("removeLast()", list, "", tail));
    }

    private void linkFrame(String kind, String message, int line, LinkView view) {
        List<Link> nodes = view.nodes();
        emit(trace, kind, message, line, Map.of("size", nodes.size(), "first", nodes.getFirst().id(),
                "last", nodes.getLast().id(), "order", String.join(" → ", nodes.stream().map(Link::id).toList())), view);
    }

    private static String letter(int index) {
        return Character.toString('A' + index);
    }

    private void accessOrder(int index) {
        LinkedHashMap<String, Integer> map = new LinkedHashMap<>(16, .75f, true);
        for (int i = 0; i < 4; i++) {
            String k = letter(i);
            map.put(k, i + 1);
            linkFrame("put", "新增 " + k + "，它排在访问链尾。", 7,
                    links("put(\"" + k + "\", " + (i + 1) + ")", map, k, ""));
        }
        String chosen = letter(index);
        boolean alreadyLast = map.lastEntry().getKey().equals(chosen);
        int found = map.get(chosen);
        linkFrame("get", "命中 " + chosen + " = " + found + "，" + (alreadyLast ? "它已在尾部，无需移动。" : "将该节点移到链尾。"), 10,
                links("get(\"" + chosen + "\")", map, chosen, ""));
        boolean contains = map.containsKey("B");
        linkFrame("contains", "containsKey 返回 " + contains + "，访问顺序没有改变。", 11,
                links("containsKey(\"B\")", map, "B", ""));
        map.put("C", 30);
        linkFrame("replace", "覆盖 C 的值也算一次访问，C 现在位于链尾。", 12,
                links("put(\"C\", 30)", map, "C", ""));
        map.putFirst("D", 40);
        linkFrame("put-first", "JDK 21 的 putFirst 显式把 D 放到开头，优先于普通访问顺序。", 13,
                links("putFirst(\"D\", 40)", map, "D", ""));
    }

    private static final class Recent extends LinkedHashMap<String, Integer> {
        private static final long serialVersionUID = 1L;
        private final int limit;
        private String evicted = "";

        Recent(int limit) {
            super(16, .75f, true);
            this.limit = limit;
        }

        @Override protected boolean removeEldestEntry(Map.Entry<String, Integer> eldest) {
            boolean remove = size() > limit;
            evicted = remove ? eldest.getKey() : "";
            return remove;
        }
    }

    private void lru(int limit) {
        Recent cache = new Recent(limit);
        for (int i = 0; i < limit; i++) {
            String k = letter(i);
            cache.put(k, i + 1);
            cacheFrame(cache, k, "put", "写入 " + k + " 后未超过上限，保留全部条目。", 11);
        }
        cache.get("A");
        cacheFrame(cache, "A", "get", "命中 A，标记为最近使用。", 13);
        cache.put("X", 100);
        cacheFrame(cache, "X", "evict", "写入 X 后超过上限，淘汰当时链首的 " + cache.evicted + "。", 14);
        Integer hit = cache.get("A");
        cacheFrame(cache, "A", "get", hit == null ? "A 已被淘汰，未命中，不调整顺序。"
                : "A 仍在缓存，读取后它成为最近使用的条目。", 15);
        cache.put("Y", 200);
        cacheFrame(cache, "Y", "evict", "再插入 Y，回调返回 true，淘汰 " + cache.evicted + "。", 16);
    }

    private void cacheFrame(Recent cache, String focus, String kind, String message, int line) {
        String evicted = kind.equals("evict") ? cache.evicted : "";
        String operation = (kind.equals("get") ? "get" : "put") + "(\"" + focus + "\"" +
                (kind.equals("get") ? "" : ", " + cache.lastEntry().getValue()) + ")";
        emit(trace, kind, message, line, Map.of("size", cache.size(), "limit", cache.limit,
                "LRU", cache.firstEntry().getKey(), "MRU", cache.lastEntry().getKey(),
                "evicted", evicted.isEmpty() ? "无" : evicted), links(operation, cache, focus, evicted));
    }

    private void heap(int value) {
        List<String> pairs = new ArrayList<>();
        PriorityQueue<Integer> queue = new PriorityQueue<>((a, b) -> {
            pairs.add(a + " " + (a < b ? "<" : a > b ? ">" : "=") + " " + b);
            return Integer.compare(a, b);
        });
        for (int item : new int[]{8, 4, 6, 9, 5}) {
            queue.offer(item);
            heapFrame("offer", "插入 " + item + "，检查它与父节点的比较。", 7,
                    queue, "offer(" + item + ")", pairs);
        }
        queue.offer(value);
        heapFrame("offer", "插入指定值 " + value + "，现在堆顶为 " + queue.peek() + "。", 9,
                queue, "offer(" + value + ")", pairs);
        int top = queue.peek();
        heapFrame("peek", "peek 只读取堆顶 " + top + "，不调整堆。", 10, queue, "peek()", pairs);
        for (int i = 0; i < 2; i++) {
            int first = queue.poll();
            heapFrame("poll", "取出最小值 " + first + "，末元素补位并向下调整，新堆顶是 " + queue.peek() + "。",
                    11 + i, queue, "poll() → " + first, pairs);
        }
    }

    private void heapFrame(String kind, String message, int line, PriorityQueue<Integer> queue,
                           String operation, List<String> pairs) {
        emit(trace, kind, message, line, Map.of("size", queue.size(), "peek", queue.peek(),
                "comparisons", pairs.size()), array("heap", operation, queue, pairs));
        pairs.clear();
    }

    private void redBlackTree(int key) {
        TreeMap<Integer, Integer> map = new TreeMap<>();
        for (int k : new int[]{10, 5, 1, 15, 20, 6, 8}) {
            map.put(k, k);
            treeFrame("put", "插入 " + k + "，比较操作前后的根节点与颜色。", 7,
                    tree("put(" + k + ", " + k + ")", map, String.valueOf(k)));
        }
        Integer old = map.put(key, 99);
        treeFrame(old == null ? "put" : "replace", old == null ? "插入指定键 " + key + "，观察局部结构。"
                : "键 " + key + " 已存在，值从 " + old + " 变为 99，没有增加节点。", 9,
                tree("put(" + key + ", 99)", map, String.valueOf(key)));
        map.remove(5);
        treeFrame("delete", "删除键 5，沿每条路径检查黑节点数。", 10, tree("remove(5)", map, "5"));
        map.remove(10);
        treeFrame("delete", "删除键 10，中序遍历仍按键递增。", 11, tree("remove(10)", map, "10"));
    }

    private void treeFrame(String kind, String message, int line, TreeView view) {
        Map<String, Node> byId = new LinkedHashMap<>();
        for (Node node : view.nodes()) byId.put(node.id(), node);
        int blackCount = 0;
        for (Node node = byId.get(view.root()); node != null; node = byId.get(node.left())) {
            if (!node.red()) blackCount++;
        }
        emit(trace, kind, message, line, Map.of("size", byId.size(), "root", view.root(),
                "中序遍历", String.join(" · ", byId.keySet()), "最左路径黑节点数（不含 NIL）", blackCount), view);
    }

    private void deque(int count) {
        ArrayDeque<String> deque = new ArrayDeque<>(4);
        dequeFrame("create", "初始可放 4 项，底层数组多留一个空槽。", 5, deque, "new ArrayDeque<>(4)");
        for (char c = 'A'; c <= 'D'; c++) {
            deque.addLast(String.valueOf(c));
            dequeFrame("append", "从尾部追加 " + c + "，tail 指向下一次写入位置。", 7, deque, "addLast(\"" + c + "\")");
        }
        for (int i = 0; i < count; i++) {
            String first = deque.pollFirst();
            dequeFrame("poll-first", "取出队首 " + first + "，原槽清空，head 前进一格。", 10, deque, "pollFirst()");
        }
        for (int i = 0; i <= count; i++) {
            String item = letter(i + 4);
            ArrayView before = array("deque", "", deque, List.of());
            deque.addLast(item);
            String operation = "addLast(\"" + item + "\")";
            ArrayView after = array("deque", operation, deque, List.of());
            if (before.slots().size() < after.slots().size()) {
                dequeFrame("grow", "填到没有空槽，扩容并移动一段元素，逻辑顺序不变。", 13, deque, operation);
            } else if (after.tail() < before.tail()) {
                dequeFrame("wrap", "写到数组末端，tail 回绕到 0，下一次可复用前面的空位。", 13, deque, operation);
            } else {
                dequeFrame("append", "尾部写入 " + item + "，复用前面腾出的空位。", 13, deque, operation);
            }
        }
        deque.addFirst("X");
        dequeFrame("push", "从队首插入 X，head 反向移动。", 15, deque, "addFirst(\"X\")");
        String last = deque.pollLast();
        dequeFrame("poll-last", "从队尾取出 " + last + "，tail 回退一格。", 16, deque, "pollLast()");
    }

    private void dequeFrame(String kind, String message, int line, ArrayDeque<String> deque, String operation) {
        ArrayView view = array("deque", operation, deque, List.of());
        emit(trace, kind, message, line, Map.of("size", deque.size(), "length", view.slots().size(),
                "head", view.head(), "tail", view.tail(), "逻辑顺序", deque.toString()), view);
    }
}
