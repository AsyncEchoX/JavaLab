package lab.server;

import java.io.IOException;
import java.nio.file.Path;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;

@SpringBootApplication
public class JavaLab {
    public static void main(String[] args) {
        var application = new SpringApplication(JavaLab.class);
        var context = (ServletWebServerApplicationContext) application.run(args);
        System.out.println("JAVALAB_READY " + context.getWebServer().getPort());
        System.out.flush();
        if (Boolean.getBoolean("lab.parent")) {
            // Keep main alive until the last worker and its files have been reaped.
            // A daemon waiter could disappear as Tomcat stopped its last platform thread.
            var runner = context.getBean(ExperimentRunner.class);
            try {
                System.in.read();
            } catch (IOException ignored) {
                // Electron closing stdin and a broken pipe both mean the owner is gone.
            } finally {
                try { runner.close(); }
                finally { context.close(); }
            }
        }
    }

    static Path dataDirectory() {
        return Path.of(System.getProperty("lab.data", ".cache")).toAbsolutePath();
    }
}
