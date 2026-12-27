package lab.worker;

import javax.tools.*;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

/** Single-source javac and javap. A compiled student class never becomes a runtime class. */
final class JvmCompiler {
    static final int MAX_SOURCE_BYTES = 16 * 1024;
    private static final int MAX_CLASSES = 16;
    private static final int MAX_OUTPUT_BYTES = 256 * 1024;
    private static final int DISASSEMBLY_CHARS = 24_000;

    record Result(Map<String, byte[]> classes, List<Problem> diagnostics) {}
    record Problem(int line, int column, String text) {}

    static String shortText(String text, int limit) {
        if (text.length() <= limit) return text;
        int cut = Character.isHighSurrogate(text.charAt(limit - 1)) ? limit - 1 : limit;
        return text.substring(0, cut) + "…";
    }

    private static final class Source extends SimpleJavaFileObject {
        private final String source;

        Source(String source) {
            super(URI.create("string:///Snippet.java"), Kind.SOURCE);
            this.source = source;
        }

        @Override public CharSequence getCharContent(boolean ignoreEncodingErrors) { return source; }

        // No filename provided. Let javac parse Unicode, comments and the actual type names.
        @Override public boolean isNameCompatible(String name, Kind kind) {
            return kind == Kind.SOURCE && !name.equals("module-info") && !name.equals("package-info");
        }
    }

    private static final class Outputs extends ForwardingJavaFileManager<StandardJavaFileManager> {
        private final Map<String, ByteArrayOutputStream> classes = new LinkedHashMap<>();
        private int total;

        Outputs(StandardJavaFileManager delegate) throws IOException {
            super(delegate);
            delegate.setLocationFromPaths(StandardLocation.CLASS_PATH, List.of());
            delegate.setLocationFromPaths(StandardLocation.SOURCE_PATH, List.of());
        }

        @Override public JavaFileObject getJavaFileForOutput(Location location, String className,
                JavaFileObject.Kind kind, FileObject sibling) throws IOException {
            if (kind != JavaFileObject.Kind.CLASS || classes.size() >= MAX_CLASSES)
                throw new IOException("单次最多生成 " + MAX_CLASSES + " 个类");
            var bytes = new ByteArrayOutputStream();
            classes.put(className, bytes);
            return new SimpleJavaFileObject(URI.create("memory:///Class" + classes.size() + ".class"), kind) {
                @Override public OutputStream openOutputStream() {
                    return new OutputStream() {
                        private void reserve(int size) throws IOException {
                            total += size;
                            if (total > MAX_OUTPUT_BYTES) throw new IOException("编译输出超过 256 KiB");
                        }
                        @Override public void write(int b) throws IOException {
                            reserve(1);
                            bytes.write(b);
                        }
                        @Override public void write(byte[] b, int off, int len) throws IOException {
                            reserve(len);
                            bytes.write(b, off, len);
                        }
                    };
                }
            };
        }

        @Override public FileObject getFileForOutput(Location location, String pkg, String rel, FileObject sibling)
                throws IOException {
            throw new IOException("实验仅支持在内存中生成 .class");
        }
    }

    static Result compile(String source) throws IOException {
        if (source == null || source.isBlank()) throw new IllegalArgumentException("请输入一个 Java 类");
        if (source.getBytes(StandardCharsets.UTF_8).length > MAX_SOURCE_BYTES)
            throw new IllegalArgumentException("源码不能超过 16 KiB（按 UTF-8 计算）");
        var compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("缺少 JDK 编译器，请检查随附的 JDK 21");
        List<Problem> problems = new ArrayList<>();
        DiagnosticListener<JavaFileObject> listener = diagnostic -> {
            if (diagnostic.getKind() == Diagnostic.Kind.ERROR && problems.size() < 8)
                problems.add(new Problem(Math.max(0, (int) diagnostic.getLineNumber()),
                        Math.max(0, (int) diagnostic.getColumnNumber()),
                        shortText(diagnostic.getMessage(Locale.SIMPLIFIED_CHINESE), 360)));
        };
        var classes = new LinkedHashMap<String, byte[]>();
        try (var files = new Outputs(compiler.getStandardFileManager(listener, Locale.SIMPLIFIED_CHINESE,
                StandardCharsets.UTF_8))) {
            // Only the Java 21 platform API is visible. No plugins, processors, secondary sources
            // or class path entries from the installed application can participate in compilation.
            var task = compiler.getTask(Writer.nullWriter(), files, listener,
                    List.of("-proc:none", "-implicit:none", "--release", "21", "-g", "-Xmaxerrs", "8"),
                    null, List.of(new Source(source)));
            task.setLocale(Locale.SIMPLIFIED_CHINESE);
            if (Boolean.TRUE.equals(task.call())) {
                files.classes.forEach((name, bytes) -> classes.put(name, bytes.toByteArray()));
            }
        }
        if (classes.isEmpty() && problems.isEmpty()) problems.add(new Problem(0, 0, "没有生成类，请提供完整的 Java 类"));
        return new Result(classes, problems);
    }

    /** A fixed, random temporary path independent of student package and class names. */
    static String javap(byte[] bytes) throws IOException {
        var tool = java.util.spi.ToolProvider.findFirst("javap")
                .orElseThrow(() -> new IllegalStateException("缺少 javap，请检查 jdk.jdeps 模块"));
        Path file = Files.createTempFile("javalab-", ".class");
        try {
            Files.write(file, bytes);
            var text = new StringBuilder();
            var writer = new PrintWriter(new Writer() {
                @Override public void write(char[] data, int start, int length) {
                    int room = DISASSEMBLY_CHARS + 1 - text.length();
                    if (room > 0) text.append(data, start, Math.min(length, room));
                }
                @Override public void flush() {}
                @Override public void close() {}
            });
            int exit = tool.run(writer, writer, "-c", "-l", "-p", "-s", "-v", file.toString());
            writer.flush();
            if (exit != 0) throw new IOException("javap 反汇编失败，退出码 " + exit);
            String raw = text.toString().replaceFirst("^[^\\r\\n]+", "Classfile <临时文件>");
            return raw.length() > DISASSEMBLY_CHARS || text.length() > DISASSEMBLY_CHARS
                    ? shortText(raw, DISASSEMBLY_CHARS) + "\n[反汇编已截断]" : raw;
        } finally {
            Files.deleteIfExists(file);
        }
    }
}
