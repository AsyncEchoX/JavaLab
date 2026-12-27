package lab.worker;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

import static lab.worker.CollectionSnapshots.*;
import static lab.worker.CollectionsLab.emit;

final class CollectionHashLab {
    private CollectionHashLab() {}

    private record PositionKey(int raw) {
        @Override public int hashCode() { return raw; }
        @Override public String toString() { return "K"; }
    }

    static void position(Trace t, int raw, int capacity) {
        HashMap<PositionKey, Integer> map = new HashMap<>(capacity);
        PositionKey key = new PositionKey(raw);
        HashView view = hash("new HashMap<>(" + capacity + ")", map, key, List.of());
        emit(t, "create", "还没有分配桶数组。首次分配的目标长度暂存在 threshold 中。", 9,
                Map.of("size", 0, "initialCapacity", capacity, "threshold", view.threshold()), view);

        map.put(key, 10);
        view = hash("put(K, 10)", map, key, List.of());
        emit(t, "put", "混合高低位后得到 " + view.spread() + "，在当前表中定位到第 " + view.index() + " 号桶。", 10,
                variables(view, map.size()), view);
        PositionKey equal = new PositionKey(raw);
        int found = map.get(equal);
        view = hash("get(K) → " + found, map, equal, List.of());
        emit(t, "get", "新对象和原键的 hashCode 与 equals 都匹配，查到 " + found + "。", 11,
                variables(view, map.size()), view);
        int previous = map.put(equal, 20);
        view = hash("put(K, 20)", map, equal, List.of());
        emit(t, "replace", "再次写入等价键，旧值 " + previous + " 被替换为 20，size 仍为 1。", 12,
                variables(view, map.size()), view);
        map.put(null, 0);
        view = hash("put(null, 0)", map, null, List.of());
        emit(t, "null-key", "空键的扰动值固定为 0，所以它落在第 0 号桶。", 13,
                variables(view, map.size()), view);
    }

    private static Map<String, Object> variables(HashView view, int size) {
        Map<String, Object> vars = new LinkedHashMap<>();
        vars.put("size", size);
        vars.put("capacity", view.capacity());
        vars.put("threshold", view.threshold());
        vars.put("hashCode", view.raw());
        vars.put("hash", view.spread());
        vars.put("index", view.index());
        vars.put("桶内节点", view.target().nodes().size());
        return vars;
    }

    private static final class ProbeKey {
        final int id;
        final List<String> probes = new ArrayList<>();
        ProbeKey(int id) { this.id = id; }
        @Override public int hashCode() { return 5; }
        @Override public boolean equals(Object other) {
            if (!(other instanceof ProbeKey key)) return false;
            probes.add(key.toString());
            return id == key.id;
        }
        @Override public String toString() { return "K" + id; }
    }

    static void collision(Trace t, int count) {
        HashMap<ProbeKey, Integer> map = new HashMap<>(16);
        for (int i = 1; i <= count; i++) {
            ProbeKey key = new ProbeKey(i);
            map.put(key, i);
            probe(t, map, key, "put", "put(" + key + ", " + i + ")",
                    i == 1 ? "第一次插入，目标桶为空。" : "哈希相同，逐个比较后没有相等的键，追加 " + key + "。", 18);
        }
        ProbeKey last = new ProbeKey(count);
        int found = map.get(last);
        probe(t, map, last, "get", "get(" + last + ") → " + found,
                "查找链尾，equals 调用了 " + last.probes.size() + " 次。", 21);
        ProbeKey missing = new ProbeKey(0);
        Integer miss = map.get(missing);
        probe(t, map, missing, "miss", "get(K0) → " + miss,
                "遍历完整条链仍未命中，返回 null。", 23);
        ProbeKey second = new ProbeKey(2);
        map.put(second, 99);
        probe(t, map, second, "replace", "put(K2, 99)", "找到相等的 K2，原位改值，没有新节点。", 24);
        ProbeKey first = new ProbeKey(1);
        map.remove(first);
        probe(t, map, first, "remove", "remove(K1)", "删除链首 K1，K2 成为新的桶首。", 25);
    }

    private static void probe(Trace t, Map<ProbeKey, Integer> map, ProbeKey key, String kind,
                              String operation, String message, int line) {
        HashView view = hash(operation, map, key, key.probes);
        Map<String, Object> vars = variables(view, map.size());
        vars.put("equals 调用", key.probes.size());
        vars.put("比较顺序", key.probes.isEmpty() ? "无" : String.join(" → ", key.probes));
        emit(t, kind, message, line, vars, view);
    }

    static void resize(Trace t, int capacity) {
        HashMap<Integer, Integer> map = new HashMap<>(capacity);
        map.put(1, 1);
        HashView first = hash("put(1, 1)", map, 1, List.of());
        int oldCapacity = first.capacity();
        emit(t, "allocate", "请求容量 " + capacity + "，初次分配得到 " + oldCapacity + " 个桶。", 6,
                variables(first, map.size()), first);
        for (int i = 1; i <= 2; i++) {
            int key = oldCapacity * i + 1;
            map.put(key, i + 1);
            HashView view = hash("put(" + key + ", " + (i + 1) + ")", map, key, List.of());
            emit(t, "collision", "键 " + key + " 和 1 的低位相同，暂时都在 1 号桶。", 7 + i,
                    variables(view, map.size()), view);
        }
        for (int k = 2; map.size() <= first.threshold(); k++) {
            map.put(k, k);
            HashView view = hash("put(" + k + ", " + k + ")", map, k, List.of());
            boolean grew = oldCapacity < view.capacity();
            Map<String, Object> vars = variables(view, map.size());
            vars.put("oldCapacity", oldCapacity);
            vars.put("oldThreshold", first.threshold());
            String message = grew
                    ? "超过原阈值 " + first.threshold() + "，扩容到 " + view.capacity()
                    + "。原 1 号桶拆成 1 号和 " + (oldCapacity + 1) + " 号。"
                    : (map.size() == first.threshold() ? "刚好达到阈值，本次还不扩容。" : "继续填表，尚未到达扩容阈值。");
            emit(t, grew ? "resize" : "put", message, 11, vars, view);
        }
    }

    /** A total ordering avoids identity-hash tie breaking when drawing the collision tree. */
    private record TreeKey(int id) implements Comparable<TreeKey> {
        @Override public int hashCode() { return 1; }
        @Override public int compareTo(TreeKey key) { return Integer.compare(id, key.id); }
        @Override public String toString() { return "K" + id; }
    }

    static void treeify(Trace t, int capacity, boolean descending) {
        HashMap<TreeKey, Integer> map = new HashMap<>(capacity);
        HashView previous = hash("new HashMap<>(" + capacity + ")", map, new TreeKey(1), List.of());
        for (int i = 1; i <= 12; i++) {
            TreeKey key = new TreeKey(i);
            map.put(key, i);
            HashView view = hash("put(" + key + ", " + i + ")", map, key, List.of());
            boolean converted = view.target().tree() && !previous.target().tree();
            boolean grew = previous.capacity() > 0 && previous.capacity() < view.capacity();
            String message = converted ? "第 " + i + " 个冲突键插入后，桶内实际节点类型变为 TreeNode。"
                    : grew ? "原容量 " + previous.capacity() + " 小于 64，优先扩容到 " + view.capacity() + "，仍是链表。"
                    : view.target().tree() ? "插入 " + key + "，沿左右子树查看红黑结构。"
                    : "插入 " + key + " 后，桶内共有 " + map.size() + " 个链表节点。";
            treeEvent(t, converted ? "treeify" : grew ? "resize" : "put", message, 12, view, map.size());
            previous = view;
        }
        for (int i = 1; i <= 11; i++) {
            TreeKey key = new TreeKey(descending ? 13 - i : i);
            map.remove(key);
            HashView view = hash("remove(" + key + ")", map, key, List.of());
            boolean converted = previous.target().tree() && !view.target().tree();
            String message = converted ? "删除 " + key + " 后还剩 " + map.size() + " 个节点，退回链表。普通删除检查树形。"
                    : "删除 " + key + " 后还剩 " + map.size() + " 个节点，保持" + (view.target().tree() ? "红黑树。" : "链表。");
            treeEvent(t, converted ? "untreeify" : "delete", message, 15, view, map.size());
            previous = view;
        }
    }

    private static void treeEvent(Trace t, String kind, String message, int line, HashView view, int size) {
        Map<String, Object> vars = variables(view, size);
        vars.put("节点类型", view.target().tree() ? "TreeNode" : "Node");
        vars.put("root", view.target().tree() ? view.target().root() : "无");
        emit(t, kind, message, line, vars, view);
    }

    /** A barrier is used for sampling only. The merge operations are free to race. */
    static void concurrent(Trace t, int count) throws Exception {
        ConcurrentHashMap<String, Integer> map = new ConcurrentHashMap<>();
        int[] results = new int[2];
        int[] round = {0};
        Thread[] writers = new Thread[2];
        CountDownLatch start = new CountDownLatch(1);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        CyclicBarrier barrier = new CyclicBarrier(2, () -> {
            int n = ++round[0];
            HashView view = hash("merge(\"K\", 1, Integer::sum) × 2", map, "K", List.of());
            Map<String, Object> vars = Map.of("round", n, "A", results[0], "B", results[1],
                    "value", map.get("K"), "size", map.size(), "capacity", view.capacity(),
                    "sizeCtl", view.threshold(), "index", view.index());
            t.event("merge", Thread.currentThread().getName(),
                    "第 " + n + " 轮到齐，A 和 B 的 merge 分别返回 " + results[0] + "、" + results[1]
                            + "，K 当前为 " + map.get("K") + "。",
                    18, vars, Trace.states(writers), view);
        });
        for (int i = 0; i < writers.length; i++) {
            int slot = i;
            writers[i] = new Thread(() -> {
                try {
                    if (!start.await(3, TimeUnit.SECONDS)) throw new TimeoutException("等待发令超时");
                    for (int n = 0; n < count; n++) {
                        results[slot] = map.merge("K", 1, Integer::sum);
                        barrier.await(3, TimeUnit.SECONDS);
                    }
                } catch (Throwable cause) {
                    failure.compareAndSet(null, cause);
                    barrier.reset();
                }
            }, i == 0 ? "更新 A" : "更新 B");
        }
        try {
            for (Thread writer : writers) writer.start();
            t.event("start", Thread.currentThread().getName(), "两名写入者共享一张空表，准备同时累加 K。", 27,
                    Map.of("count", count, "size", map.size(), "round", 0), Trace.states(writers),
                    hash("new ConcurrentHashMap<>()", map, "K", List.of()));
            start.countDown();
            for (Thread writer : writers) {
                writer.join(4_000);
                if (writer.isAlive()) throw new TimeoutException("并发更新超时");
            }
            if (failure.get() != null) throw new IllegalStateException("并发更新失败", failure.get());
            t.event("join", Thread.currentThread().getName(), "两个写入者均已结束。键只有一个，累计值为 " + map.get("K") + "。",
                    29, Map.of("value", map.get("K"), "expected", 2 * count, "size", map.size(), "round", count),
                    Trace.states(writers), hash("get(\"K\") → " + map.get("K"), map, "K", List.of()));
        } finally {
            for (Thread writer : writers) if (writer.isAlive()) writer.interrupt();
            for (Thread writer : writers) if (writer.isAlive()) writer.join(500);
        }
    }
}
