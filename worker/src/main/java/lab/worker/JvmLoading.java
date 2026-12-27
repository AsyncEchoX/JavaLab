package lab.worker;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * The only source strings executed here are fixed by the application.
 * Student source is handled by JvmBytecode and cannot reach a defining class loader.
 */
final class JvmLoading {
    private enum Example {
        HELLO("HelloLab", """
                public class HelloLab {
                    public static int run() {
                        int n = 21;
                        return n * 2;
                    }
                }
                """),
        MARKER("Marker", """
                public class Marker {
                    static {
                        ((Runnable) Marker.class.getClassLoader()).run();
                    }
                }
                """),
        LOCAL("LocalLesson", "public class LocalLesson {}");

        final String name;
        final String source;

        Example(String name, String source) {
            this.name = name;
            this.source = source;
        }
    }

    private static final class LessonLoader extends ClassLoader implements Runnable {
        private final Example example;
        private final byte[] bytes;
        private int finds;
        private int initializations;

        private LessonLoader(Example example) throws IOException {
            super("JavaLab", JvmLoading.class.getClassLoader());
            this.example = example;
            var result = JvmCompiler.compile(example.source);
            bytes = result.classes().get(example.name);
            if (bytes == null) throw new IOException("内置示例编译失败 " + result.diagnostics());
        }

        @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
            finds++;
            if (!example.name.equals(name)) throw new ClassNotFoundException(name);
            return defineClass(name, bytes, 0, bytes.length);
        }

        void link(Class<?> type) { resolveClass(type); }
        @Override public void run() { initializations++; }
    }

    private static void stage(Trace t, String kind, String actor, String message, int line,
                              Map<String, ?> vars, List<String> stages, int index, String focus) {
        t.event(kind, actor, message, line, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "pipeline", "stages", stages, "index", index, "focus", focus));
    }

    static void runTrustedExample(Trace t) throws Exception {
        var stages = List.of("源码", "编译", "加载", "调用", "返回");
        stage(t, "source", "Java", "读取内置 HelloLab.java，只对这个固定示例执行真实调用", 1,
                Map.of("class", "HelloLab"), stages, 0, "HelloLab.java");
        var loader = new LessonLoader(Example.HELLO);
        int major = (loader.bytes[6] & 0xff) << 8 | (loader.bytes[7] & 0xff);
        stage(t, "compile", "javac", "javac --release 21 -g 生成内存中的 class 文件", 1,
                Map.of("bytes", loader.bytes.length, "major", major), stages, 1, "HelloLab.class · v" + major);
        Class<?> type = Class.forName("HelloLab", true, loader);
        stage(t, "load", "ClassLoader", "Class.forName 请求加载和初始化，核对定义加载器", 1,
                Map.of("name", type.getName(), "loader", type.getClassLoader().getName()), stages, 2,
                type.getClassLoader().getName());
        var method = type.getMethod("run");
        stage(t, "invoke", "Java", "通过反射调用内置示例的静态方法", 2,
                Map.of("method", method.getName()), stages, 3, "HelloLab.run()");
        int result = (int) method.invoke(null);
        stage(t, "returned", "Java", "真实调用返回 " + result + "，可对照源码计算", 4,
                Map.of("result", result), stages, 4, "return " + result);
    }

    static void initialization(Trace t) throws Exception {
        var stages = List.of("编译", "加载", "链接请求", "初始化", "再次请求");
        var loader = new LessonLoader(Example.MARKER);
        stage(t, "prepare-loader", "ClassLoader", "准备 Marker.class，静态块执行时会回调加载器计数", 1,
                Map.of("initializations", loader.initializations), stages, 0, "Marker.class");
        var type = Class.forName("Marker", false, loader);
        stage(t, "load", "ClassLoader", "initialize=false 取得 Class，尚未触发 Marker 的静态块", 6,
                Map.of("findClass", loader.finds, "initializations", loader.initializations), stages, 1, type.getName());
        loader.link(type);
        stage(t, "link-request", "ClassLoader", "请求 resolveClass，链接可以更早发生，符号解析也可以延迟", 7,
                Map.of("initializations", loader.initializations), stages, 2, "resolveClass(Marker)");
        var same = Class.forName("Marker", true, loader);
        stage(t, "initialize", "ClassLoader", "首次请求初始化，实际执行静态块中的回调", 3,
                Map.of("sameClass", same == type, "initializations", loader.initializations), stages, 3,
                "<clinit> × " + loader.initializations);
        Class.forName("Marker", true, loader);
        stage(t, "initialized", "ClassLoader", "同一个定义加载器再次请求，已成功初始化的同一类不重复执行静态块", 9,
                Map.of("findClass", loader.finds, "initializations", loader.initializations), stages, 4,
                "<clinit> × " + loader.initializations);
    }

    static void delegation(Trace t) throws Exception {
        var stages = List.of("JavaLab", "应用", "平台", "引导");
        var loader = new LessonLoader(Example.LOCAL);
        String[] names = {"java.lang.String", "java.sql.Driver", "lab.worker.JvmLoading", "LocalLesson", "LocalLesson"};
        int line = 9;
        for (String name : names) {
            int before = loader.finds;
            var type = loader.loadClass(name);
            ClassLoader defining = type.getClassLoader();
            String label = defining == null ? "引导加载器" : defining.getName() == null ? "未命名加载器" : defining.getName();
            int index = defining == null ? 3 : defining == ClassLoader.getPlatformClassLoader() ? 2
                    : defining == loader ? 0 : 1;
            String message = name + " 由 " + label + " 定义，" +
                    (loader.finds > before ? "本轮进入子加载器 findClass" :
                            defining == loader ? "本轮复用已加载的类" : "未调用子加载器 findClass");
            stage(t, "loader-choice", "ClassLoader", message, line++,
                    Map.of("requested", name, "definingLoader", label, "findCalls", loader.finds,
                            "childLookup", loader.finds > before), stages, index, name);
        }
    }
}
