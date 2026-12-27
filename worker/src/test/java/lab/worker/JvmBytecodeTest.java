package lab.worker;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.nio.charset.StandardCharsets;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

@Timeout(15)
class JvmBytecodeTest {
    private static List<Map<String, Object>> run(String source) throws Exception {
        var events = new ArrayList<Map<String, Object>>();
        JvmBytecode.run(Map.of("source", source), new Trace(events::add));
        return events;
    }

    private static Map<String, Object> first(List<Map<String, Object>> events, String kind) {
        return events.stream().filter(e -> e.get("kind").equals(kind)).findFirst().orElseThrow();
    }

    private static Map<?, ?> view(Map<String, Object> event) { return (Map<?, ?>) event.get("view"); }
    private static Map<?, ?> vars(Map<String, Object> event) { return (Map<?, ?>) event.get("vars"); }

    @Test void mapsRealBytecodeAndScopeToStepSnapshots() throws Exception {
        var events = run(JvmBytecode.DEMO);
        var assembly = first(events, "disassemble");
        var raw = view(assembly).get("javap").toString();
        assertTrue(raw.contains("LocalVariableTable:"));
        assertTrue(raw.contains("ireturn"));
        assertTrue(raw.contains("iadd"));
        assertFalse(raw.contains(System.getProperty("java.io.tmpdir") + "/javalab-"));
        assertEquals(65, vars(assembly).get("major"));
        var program = (JvmProgram.ProgramView) view(first(events, "code-index")).get("program");
        var entry = program.methods().stream().filter(m -> m.key().equals(program.entry())).findFirst().orElseThrow();
        assertEquals("run", entry.name());
        assertEquals(2, entry.maxStack());
        assertEquals(3, entry.maxLocals());
        assertTrue(entry.table().contains(new JvmProgram.Local(2, "sum", "I", 8, 13)));
        assertTrue(entry.ops().contains(new JvmProgram.Op(6, 8, "iadd")));
        var states = events.stream().filter(e -> e.get("kind").equals("model-step"))
                .map(e -> (JvmInterpreter.State) view(e).get("state")).toList();
        assertEquals(List.of(3), states.getFirst().stack());
        assertNull(states.getFirst().locals()[0]);
        assertEquals(List.of(3, 4), states.get(5).stack());
        assertEquals(List.of(7), states.get(6).stack());
        assertArrayEquals(new Object[]{3, 4, 7}, states.get(7).locals());
        assertTrue(states.stream().anyMatch(s -> s.calls().size() == 2 && (int) s.locals()[0] == 7));
        assertEquals(14, vars(events.getLast()).get("result"));
        assertEquals(0, vars(events.getLast()).get("depth"));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "int x=1; for (int i=1;i<=5;i++) x*=i; return x; | 120",
            "int x=5; int y=10; return y>x ? y-x : x-y; | 5",
            "int x=4; return switch(x){case 1->8;case 4->6;default->7;}; | 6",
            "int x=4; return switch(x){case 2->0;case 3->1;case 4->2;default->7;}; | 2",
            "int x=2147483647; return x+1; | -2147483648",
            "int x=-15; return (x%4)*2; | -6",
            "int x=7; int y=-3; return (x-y)/(y-x-1); | 0",
            "int x=-23; int y=5; return x/y; | -4",
            "int x=-2147483648; return x/-1; | -2147483648",
            "int x=-1; return x >>> 63; | 1",
            "int x=65535; return (char)x - (short)x; | 65536",
            "int x=65537; return (byte)(x&0xff); | 1",
            "int x=2; return (x << 3) ^ 2; | 18"
    })
    void simulatesIntegerPrograms(String body, int expected) throws Exception {
        var last = run("class Calc {static int run() {" + body + "}}").getLast();
        assertEquals("model-complete", last.get("kind"));
        assertEquals(expected, vars(last).get("result"));
    }

    @Test void modelsRecursionWithoutRecursingInTheHost() throws Exception {
        var last = run("class Calc { static int f(int n){return n>1?n*f(n-1):1;} static int run(){return f(5);} }").getLast();
        assertEquals(120, vars(last).get("result"));
        var recursive = run("class Calc {static int run(){return run();}}").getLast();
        assertEquals("model-stop", recursive.get("kind"));
        assertTrue(recursive.get("message").toString().contains("16 层"));
    }

    @Test void modelsPrintWithoutDefiningStudentClassesOrExecutingInitializers() throws Exception {
        String key = "lab.worker.JvmBytecodeTest.shouldNotChange";
        assertNull(System.getProperty(key));
        var events = run("""
                package demo;
                public class 演示 {
                    static { System.setProperty("lab.worker.JvmBytecodeTest.shouldNotChange", "unexpected"); }
                    public static void main(String[] args) {
                        System.out.println("中文");
                        System.setProperty("lab.worker.JvmBytecodeTest.shouldNotChange", "unexpected");
                    }
                }
                """);
        assertNull(System.getProperty(key));
        assertEquals("demo.演示", vars(first(events, "disassemble")).get("class"));
        assertTrue(events.stream().anyMatch(e -> "中文".equals(vars(e).get("模拟打印"))));
        assertEquals("model-stop", events.getLast().get("kind"));
    }

    @Test void surfacesCompilerDiagnosticsAndHidesApplicationClasspath() throws Exception {
        var event = run("class Bad {\n static int run(){return missing;}\n}").getLast();
        assertEquals("compile-error", event.get("kind"));
        assertEquals(2, event.get("line"));
        assertTrue(event.get("message").toString().contains("missing"));
        assertEquals("compile-error", run("class Bad { lab.worker.Trace app; }").getLast().get("kind"));
        assertEquals("compile-error", run("// no class").getLast().get("kind"));
    }

    @Test void doesNotClaimUnsupportedCodeWasExecuted() throws Exception {
        for (var source : List.of("class A { int x; }", "class A { static long run(){return 4L;} }",
                "class A { static int run(){int z=0; return 7/z;} }",
                "class A { static Object run(){return new Object();} }")) {
            var events = run(source);
            assertNotNull(first(events, "disassemble"));
            assertEquals("model-stop", events.getLast().get("kind"));
            assertFalse(events.stream().anyMatch(e -> "model-complete".equals(e.get("kind"))));
        }
    }

    @Test void clampsInfiniteLoopsAndHugeInput() throws Exception {
        var events = run("class Loop {static void run(){for(;;){}}}");
        assertEquals(JvmInterpreter.MAX_STEPS, vars(events.getLast()).get("steps"));
        assertEquals("model-stop", events.getLast().get("kind"));
        String huge = "//" + "测".repeat(5500);
        assertTrue(huge.length() < JvmCompiler.MAX_SOURCE_BYTES);
        assertTrue(huge.getBytes(StandardCharsets.UTF_8).length > JvmCompiler.MAX_SOURCE_BYTES);
        assertThrows(IllegalArgumentException.class, () -> run(huge));
        assertThrows(IllegalArgumentException.class, () -> run("  "));
        var classes = new StringBuilder("class Many {");
        for (int i = 0; i < 20; i++) classes.append("static class Nested").append(i).append("{}");
        assertEquals("compile-error", run(classes + "}").getLast().get("kind"));
        var limit = run("class Large { static int run(){int x=7;" + "x++;".repeat(380) + "return x;}}");
        assertNotNull(first(limit, "disassemble"));
        assertEquals("model-stop", limit.getLast().get("kind"));
    }
}
