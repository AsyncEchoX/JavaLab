import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaFileObject;
import javax.tools.ToolProvider;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;

/**
 * Compile each displayed Java snippet as an independent unit. No generated class is loaded or executed.
 * Annotation processors and implicit source lookups are disabled. A fresh output folder prevents one
 * lesson's Demo.class from satisfying imports in another lesson.
 */
class CompileLessons {
    public static void main(String[] args) throws Exception {
        if (Runtime.version().feature() != 21) {
            throw new IllegalStateException("请使用 JDK 21，当前为 " + Runtime.version());
        }
        var compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("缺少 Java 编译器");
        var root = Path.of(args[0]);
        var empty = Files.createDirectory(root.resolve("_empty"));
        int total = 0;
        int errors = 0;
        try (var paths = Files.walk(root, 2);
             var manager = compiler.getStandardFileManager(null, Locale.ROOT, StandardCharsets.UTF_8)) {
            for (Path unit : paths.filter(p -> p.toString().endsWith(".java")).sorted().toList()) {
                var target = Files.createDirectory(unit.getParent().resolve("out"));
                var diagnostics = new DiagnosticCollector<JavaFileObject>();
                var options = List.of("--release", "21", "-proc:none", "-implicit:none", "-encoding", "UTF-8",
                        "-classpath", System.getProperty("java.class.path"), "-sourcepath", empty.toString(),
                        "-d", target.toString());
                var task = compiler.getTask(null, manager, diagnostics, options, null,
                        manager.getJavaFileObjectsFromPaths(List.of(unit)));
                total++;
                if (!task.call()) {
                    errors++;
                    for (var problem : diagnostics.getDiagnostics()) {
                        if (problem.getKind() == Diagnostic.Kind.ERROR) {
                            System.err.printf("%s:%d %s%n", root.relativize(unit), problem.getLineNumber(),
                                    problem.getMessage(Locale.ROOT));
                        }
                    }
                }
            }
        }
        if (errors > 0 || total == 0) throw new AssertionError("未通过编译的示例 " + errors + " / " + total);
        System.out.println(total);
        System.out.println(System.getProperty("java.runtime.version"));
        System.out.println(System.getProperty("java.home"));
    }
}
