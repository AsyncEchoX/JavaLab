package lab.worker;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static lab.worker.CollectionSnapshots.*;
import static org.junit.jupiter.api.Assertions.*;

class CollectionsLabTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    private record Frame(String kind, int line, Map<?, ?> vars, Map<?, ?> threads, Object view) {
        HashView hash() { return (HashView) view; }
        ArrayView array() { return (ArrayView) view; }
        LinkView link() { return (LinkView) view; }
        TreeView tree() { return (TreeView) view; }
    }

    private static List<Frame> run(String id, Map<String, Object> options) throws Exception {
        List<Frame> result = new ArrayList<>();
        CollectionsLab.run(id, options, new Trace(row -> {
            assertEquals(result.size() + 1, row.get("seq"));
            assertFalse(((String) row.get("message")).isBlank());
            assertFalse(((String) row.get("actor")).isBlank());
            result.add(new Frame((String) row.get("kind"), (Integer) row.get("line"),
                    (Map<?, ?>) row.get("vars"), (Map<?, ?>) row.get("threads"), row.get("view")));
        }));
        return result;
    }

    private static List<Frame> run(String id) throws Exception { return run(id, Map.of()); }

    @ParameterizedTest
    @ValueSource(strings = {"arraylist", "linkedlist", "hashmap", "hashmap-collision", "hashmap-resize",
            "hashmap-tree", "linkedhashmap", "lru", "concurrenthashmap", "priorityqueue", "treemap", "arraydeque"})
    void everyCollectionFrameIsBoundedSerializableAndHasARealSnapshot(String id) throws Exception {
        List<Frame> frames = run(id);
        assertTrue(frames.size() >= 4 && frames.size() < 30);
        for (Frame e : frames) {
            assertTrue(e.line > 0);
            assertFalse(e.vars.isEmpty());
            assertFalse(e.threads.isEmpty());
            byte[] bytes = JSON.writeValueAsBytes(e.view);
            assertTrue(bytes.length < 4096);
            var encoded = JSON.readTree(bytes);
            assertFalse(encoded.path("type").asText("").isEmpty());
            assertFalse(encoded.path("operation").asText("").isEmpty());
        }
    }

    @Test void arrayListGrowsLazilyAndShrinksOnlyWhenAsked() throws Exception {
        var events = run("arraylist");
        assertEquals(0, events.getFirst().array().slots().size());
        assertEquals(List.of(10, 15, 22), events.stream().filter(e -> e.kind.equals("grow"))
                .map(e -> e.array().slots().size()).toList());
        assertEquals(22, events.get(17).array().slots().size());
        assertEquals("", events.get(17).array().slots().get(15));
        assertEquals(15, events.getLast().array().slots().size());
        assertEquals("", events.get(1).array().slots().get(1), "Old frames must not be backed by a mutable array");
        assertTrue(run("arraylist", Map.of("count", 1)).getLast().array().slots().isEmpty());
        assertEquals(23, run("arraylist", Map.of("count", 24)).getLast().array().slots().size());
    }

    private static void checkLinks(LinkView v) {
        for (int i = 0; i < v.nodes().size(); i++) {
            Link node = v.nodes().get(i);
            assertEquals(i == 0 ? "" : v.nodes().get(i - 1).id(), node.prev());
            assertEquals(i == v.nodes().size() - 1 ? "" : v.nodes().get(i + 1).id(), node.next());
        }
    }

    private static List<String> ids(LinkView v) {
        return v.nodes().stream().map(Link::id).toList();
    }

    @Test void doublyLinkedPointersAndBothEndpointsAreObserved() throws Exception {
        for (int index = 0; index <= 3; index++) {
            var events = run("linkedlist", Map.of("index", index));
            events.forEach(e -> checkLinks(e.link()));
            assertEquals("X", events.get(1).link().nodes().get(index).id());
            assertFalse(ids(events.get(2).link()).contains("B"));
            assertEquals("H", events.getLast().link().nodes().getFirst().id());
            assertEquals(index == 3 ? "X" : "C", events.getLast().link().removed());
        }
    }

    @Test void signedHashAndCapacityRoundingMatchActualTable() throws Exception {
        for (int raw : new int[]{Integer.MIN_VALUE, -1, 0, 7, 65541, Integer.MAX_VALUE}) {
            for (int requested : new int[]{1, 3, 8, 15, 16, 63, 64}) {
                var events = run("hashmap", Map.of("hash", raw, "capacity", requested));
                assertEquals(0, events.getFirst().hash().capacity());
                HashView insert = events.get(1).hash();
                assertEquals(requested == 1 ? 2 : Integer.highestOneBit(requested - 1) << 1, insert.capacity());
                int spread = raw ^ (raw >>> 16);
                assertEquals(spread, insert.spread());
                assertEquals(spread & (insert.capacity() - 1), insert.buckets().getFirst().index());
                assertEquals("10", insert.target().nodes().getFirst().value());
                assertEquals("20", events.get(3).hash().target().nodes().getFirst().value());
                assertEquals(1, events.get(3).vars.get("size"));
                assertEquals(0, events.getLast().hash().index());
                assertTrue(events.getLast().hash().target().nodes().stream().anyMatch(n -> n.id().equals("null")));
            }
        }
    }

    @Test void collisionProbesCountActualEqualsCallsIncludingMisses() throws Exception {
        for (int count = 2; count <= 8; count++) {
            var events = run("hashmap-collision", Map.of("count", count));
            List<String> keys = IntStream.rangeClosed(1, count).mapToObj(i -> "K" + i).toList();
            assertEquals(keys, events.get(count).hash().probes());
            assertEquals(keys, events.get(count + 1).hash().probes());
            assertEquals(List.of("K1", "K2"), events.get(count + 2).hash().probes());
            assertEquals("99", events.getLast().hash().target().nodes().getFirst().value());
            assertEquals(count - 1, events.getLast().hash().target().nodes().size());
            assertTrue(events.stream().noneMatch(e -> e.hash().target().tree()));
        }
    }

    private static List<String> bucketKeys(HashView view, int index) {
        return view.buckets().stream().filter(b -> b.index() == index).findFirst().orElseThrow()
                .nodes().stream().map(Node::id).toList();
    }

    @Test void splitPreservesRelativeOrderAndMovesTheHighBitGroup() throws Exception {
        for (int requested = 4; requested <= 16; requested++) {
            var events = run("hashmap-resize", Map.of("capacity", requested));
            HashView before = events.get(events.size() - 2).hash();
            HashView after = events.getLast().hash();
            int n = before.capacity();
            assertEquals(before.threshold(), events.get(events.size() - 2).vars.get("size"));
            assertEquals(before.threshold() + 1, events.getLast().vars.get("size"));
            assertEquals(2 * n, after.capacity());
            assertEquals(List.of("1", "" + (1 + n), "" + (1 + 2 * n)), bucketKeys(before, 1));
            assertEquals(List.of("1", "" + (1 + 2 * n)), bucketKeys(after, 1));
            assertEquals(List.of("" + (1 + n)), bucketKeys(after, n + 1));
        }
    }

    /** Verify graphs as trees: ordering, no cycles, red parents, equal black depth and reachability. */
    private static void checkRb(List<Node> nodes, String root) {
        Map<String, Node> graph = nodes.stream().collect(Collectors.toMap(Node::id, Function.identity()));
        assertFalse(graph.get(root).red());
        Set<String> seen = new HashSet<>();
        depth(graph, root, false, -1, Integer.MAX_VALUE, seen);
        assertEquals(graph.keySet(), seen);
    }

    private static int depth(Map<String, Node> graph, String id, boolean parentRed, int min, int max, Set<String> seen) {
        if (id.isEmpty()) return 0;
        assertTrue(seen.add(id));
        Node node = graph.get(id);
        assertNotNull(node);
        assertFalse(parentRed && node.red());
        int current = Integer.parseInt(id.replace("K", ""));
        assertTrue(min < current && current < max);
        int left = depth(graph, node.left(), node.red(), min, current, seen);
        int right = depth(graph, node.right(), node.red(), current, max, seen);
        assertEquals(left, right);
        return left + (node.red() ? 0 : 1);
    }

    @Test void treeifyChecksCapacityAndUntreeifyDependsOnDeletionShape() throws Exception {
        for (int requested : new int[]{16, 17, 32, 33, 64}) {
            for (int descending : new int[]{0, 1}) {
                var frames = run("hashmap-tree", Map.of("capacity", requested, "descending", descending));
                Frame tree = frames.stream().filter(e -> e.kind.equals("treeify")).findFirst().orElseThrow();
                assertEquals(64, tree.hash().capacity());
                assertEquals(requested <= 16 ? 11 : requested <= 32 ? 10 : 9, tree.vars.get("size"));
                Frame chain = frames.stream().filter(e -> e.kind.equals("untreeify")).findFirst().orElseThrow();
                assertEquals(descending == 1 ? 3 : 6, chain.vars.get("size"));
                for (Frame frame : frames) {
                    Bucket bucket = frame.hash().target();
                    assertEquals(frame.vars.get("size"), bucket.nodes().size());
                    if (bucket.tree()) checkRb(bucket.nodes(), bucket.root());
                }
            }
        }
    }

    @Test void accessOrderAndExplicitSequencing() throws Exception {
        for (int index = 0; index <= 3; index++) {
            List<Frame> frames = run("linkedhashmap", Map.of("index", index));
            frames.forEach(e -> checkLinks(e.link()));
            String selected = "ABCD".substring(index, index + 1);
            assertEquals(selected, ids(frames.get(4).link()).getLast());
            assertEquals(ids(frames.get(4).link()), ids(frames.get(5).link()));
            assertEquals("C", ids(frames.get(6).link()).getLast());
            assertEquals("D", ids(frames.get(7).link()).getFirst());
        }
    }

    @Test void lruEvictsAtTheHeadAndAReadCanChangeTheVictim() throws Exception {
        for (int limit = 1; limit <= 5; limit++) {
            List<Frame> frames = run("lru", Map.of("limit", limit));
            for (Frame e : frames) {
                checkLinks(e.link());
                assertTrue(e.link().nodes().size() <= limit);
                assertFalse(ids(e.link()).contains(e.link().removed()));
            }
            assertEquals(limit == 1 ? "A" : "B", frames.get(limit + 1).link().removed());
            assertEquals("Y", ids(frames.getLast().link()).getLast());
        }
    }

    @Test void concurrentMergesAreAtomicAndWorkersTerminate() throws Exception {
        for (int n : new int[]{2, 4, 16, 16, 16}) {
            List<Frame> frames = run("concurrenthashmap", Map.of("count", n));
            assertEquals(n + 2, frames.size());
            for (int i = 1; i <= n; i++) {
                Frame frame = frames.get(i);
                assertEquals(Set.of(2 * i, 2 * i - 1), Set.of(frame.vars.get("A"), frame.vars.get("B")));
                assertEquals(2 * i, frame.vars.get("value"));
                assertEquals("" + (2 * i), frame.hash().target().nodes().getFirst().value());
            }
            assertEquals(Map.of("更新 A", "TERMINATED", "更新 B", "TERMINATED"), frames.getLast().threads);
        }
    }

    @Test void heapPropertyHoldsAtEveryFrameEvenWithDuplicateValues() throws Exception {
        for (int value : new int[]{-99, 2, 5, 8, 99}) {
            List<Frame> frames = run("priorityqueue", Map.of("value", value));
            for (Frame e : frames) {
                ArrayView view = e.array();
                for (int i = 1; i < view.size(); i++) {
                    assertTrue(Integer.parseInt(view.slots().get((i - 1) >>> 1)) <= Integer.parseInt(view.slots().get(i)));
                }
            }
            assertEquals(Math.min(value, 4), frames.get(6).vars.get("peek"));
            assertTrue(frames.get(6).array().comparisons().isEmpty());
            assertFalse(frames.get(7).array().comparisons().isEmpty());
        }
    }

    @Test void treeMapMaintainsAllRedBlackInvariantsForEveryInputKey() throws Exception {
        for (int key = 0; key < 100; key++) {
            List<Frame> frames = run("treemap", Map.of("key", key));
            for (Frame e : frames) checkRb(e.tree().nodes(), e.tree().root());
            boolean replace = Set.of(10, 5, 1, 15, 20, 6, 8).contains(key);
            assertEquals(replace ? "replace" : "put", frames.get(7).kind);
            assertEquals(replace ? 5 : 6, frames.getLast().tree().nodes().size());
        }
    }

    @Test void dequeWrapsAndPreservesLogicalOrderAfterGrowth() throws Exception {
        for (int count = 1; count <= 4; count++) {
            List<Frame> frames = run("arraydeque", Map.of("count", count));
            assertTrue(frames.stream().anyMatch(e -> e.kind.equals("wrap")));
            assertTrue(frames.stream().anyMatch(e -> e.kind.equals("grow")));
            assertEquals(12, frames.getLast().array().slots().size());
            for (Frame e : frames) {
                ArrayView v = e.array();
                int n = v.slots().size();
                assertEquals("", v.slots().get(v.tail()));
                assertEquals(v.size(), Math.floorMod(v.tail() - v.head(), n));
                var logical = IntStream.range(0, v.size()).mapToObj(i -> v.slots().get((i + v.head()) % n)).toList();
                assertEquals(e.vars.get("逻辑顺序"), logical.toString());
            }
        }
    }

    @Test void invalidOrOversizedOptionsDoNotStartAWorkload() {
        for (Object bad : List.of(-1, 0, 25, Integer.MAX_VALUE, 4_294_967_297L, 4.5, "24", true)) {
            assertThrows(IllegalArgumentException.class, () -> run("arraylist", Map.of("count", bad)));
        }
        assertThrows(IllegalArgumentException.class, () -> run("hashmap-tree", Map.of("descending", 2)));
        assertThrows(IllegalArgumentException.class, () -> run("hashmap", Map.of("hash", 2_147_483_648L)));
        assertThrows(IllegalArgumentException.class, () -> run("unregistered"));
    }
}
