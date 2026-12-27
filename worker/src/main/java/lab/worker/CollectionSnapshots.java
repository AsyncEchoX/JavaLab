package lab.worker;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Read-only observations for the fixed OpenJDK 21 collection examples.
 * Never serialize a live JDK node or call LinkedHashMap.get while taking a snapshot:
 * get itself can mutate the access order. Empty strings denote unused cells or null links.
 */
final class CollectionSnapshots {
    private CollectionSnapshots() {}

    record ArrayView(String type, String operation, List<String> slots, int size, int head,
                     int tail, List<String> comparisons) {}
    record Link(String id, String value, String prev, String next) {}
    record LinkView(String type, String operation, List<Link> nodes, String focus, String removed) {}
    record Node(String id, String value, String left, String right, boolean red) {}
    record Bucket(int index, List<Node> nodes, String root) {
        boolean tree() { return !root.isEmpty(); }
    }
    record HashView(String type, String operation, int capacity, int threshold, List<Bucket> buckets,
                    String focus, int raw, int spread, int index, List<String> probes) {
        Bucket target() {
            return buckets.stream().filter(b -> b.index == index).findFirst()
                    .orElseGet(() -> new Bucket(index, List.of(), ""));
        }
    }
    record TreeView(String type, String operation, List<Node> nodes, String root, String focus) {}

    private static Object read(Object owner, String name) {
        Class<?> type = owner.getClass();
        while (type != null) {
            try {
                Field field = type.getDeclaredField(name);
                if (!field.trySetAccessible()) {
                    throw new IllegalStateException("无法读取集合结构，请在实验子 JVM 开放 java.base/"
                            + type.getPackageName() + " 给 ALL-UNNAMED");
                }
                return field.get(owner);
            } catch (NoSuchFieldException inherited) {
                type = type.getSuperclass();
            } catch (IllegalAccessException denied) {
                throw new IllegalStateException("JDK 拒绝访问字段 " + name, denied);
            }
        }
        throw new IllegalStateException("本实验需要 OpenJDK 21 的字段 " + owner.getClass().getName() + "." + name);
    }

    private static int number(Object object, String field) {
        return (int) read(object, field);
    }

    static ArrayView array(String type, String operation, Collection<?> data, List<String> comparisons) {
        String field = switch (type) {
            case "deque" -> "elements";
            case "heap" -> "queue";
            case "array" -> "elementData";
            default -> throw new IllegalArgumentException("未知数组类型 " + type);
        };
        Object[] elements = (Object[]) read(data, field);
        List<String> slots = Arrays.stream(elements).map(v -> Objects.toString(v, "")).toList();
        boolean ring = type.equals("deque");
        return new ArrayView(type, operation, slots, data.size(),
                ring ? number(data, "head") : -1, ring ? number(data, "tail") : -1, List.copyOf(comparisons));
    }

    private static String key(Object node, String field) {
        return node == null ? "" : String.valueOf(read(node, field));
    }

    static LinkView links(String operation, Object structure, String focus, String removed) {
        boolean ordered = structure instanceof LinkedHashMap<?, ?>;
        String id = ordered ? "key" : "item";
        String next = ordered ? "after" : "next";
        String prev = ordered ? "before" : "prev";
        Object current = read(structure, ordered ? "head" : "first");
        List<Link> nodes = new ArrayList<>();
        while (current != null) {
            Object following = read(current, next);
            nodes.add(new Link(key(current, id), ordered ? key(current, "value") : "",
                    key(read(current, prev), id), key(following, id)));
            current = following;
        }
        return new LinkView(ordered ? "order" : "linked", operation, List.copyOf(nodes), focus, removed);
    }

    /** Read tree colors directly. TreeMap.RED is false, whereas HashMap.TreeNode.red is true for red. */
    private static Node node(Object entry, boolean tree, boolean treeMap) {
        String left = tree ? key(read(entry, "left"), "key") : "";
        String right = tree ? key(read(entry, "right"), "key") : "";
        boolean red = tree && (treeMap ? !(boolean) read(entry, "color") : (boolean) read(entry, "red"));
        return new Node(key(entry, "key"), String.valueOf(((Map.Entry<?, ?>) entry).getValue()), left, right, red);
    }

    /** The ConcurrentHashMap example invokes this only at a barrier or after both threads terminate. */
    static HashView hash(String operation, Map<?, ?> map, Object key, List<String> probes) {
        boolean concurrent = map instanceof ConcurrentHashMap<?, ?>;
        Object[] table = (Object[]) read(map, "table");
        int capacity = table == null ? 0 : table.length;
        int raw = Objects.hashCode(key);
        int spread = raw ^ (raw >>> 16);
        if (concurrent) spread &= Integer.MAX_VALUE;
        int index = capacity == 0 ? -1 : (capacity - 1) & spread;
        List<Bucket> buckets = new ArrayList<>();
        for (int i = 0; i < capacity; i++) {
            Object current = table[i];
            if (current == null) continue;
            boolean tree = current.getClass().getName().equals("java.util.HashMap$TreeNode");
            String root = "";
            List<Node> chain = new ArrayList<>();
            while (current != null) {
                if (tree && read(current, "parent") == null) root = key(current, "key");
                if ((number(current, "hash") & (capacity - 1)) != i) {
                    throw new IllegalStateException("节点的 hash 与实际桶号不符");
                }
                chain.add(node(current, tree, false));
                current = read(current, "next");
            }
            buckets.add(new Bucket(i, List.copyOf(chain), root));
        }
        return new HashView(concurrent ? "concurrent" : "hash", operation, capacity,
                number(map, concurrent ? "sizeCtl" : "threshold"), List.copyOf(buckets),
                String.valueOf(key), raw, spread, index, List.copyOf(probes));
    }

    private static void visit(Object current, List<Node> nodes) {
        if (current == null) return;
        visit(read(current, "left"), nodes);
        nodes.add(node(current, true, true));
        visit(read(current, "right"), nodes);
    }

    static TreeView tree(String operation, TreeMap<?, ?> map, String focus) {
        Object root = read(map, "root");
        List<Node> nodes = new ArrayList<>();
        visit(root, nodes);
        return new TreeView("tree", operation, List.copyOf(nodes), key(root, "key"), focus);
    }
}
