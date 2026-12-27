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
        if (Boolean.getBoolean("lab.parent")) {
            Thread.ofPlatform().name("JavaLab-Electron-parent").daemon().start(() -> {
                try {
                    System.in.read();
                } catch (IOException ignored) {
                    // Electron closing stdin and a broken pipe both mean the owner is gone.
                } finally {
                    context.close();
                }
            });
        }
        System.out.println("JAVALAB_READY " + context.getWebServer().getPort());
        System.out.flush();
    }

    static Path dataDirectory() {
        return Path.of(System.getProperty("lab.data", ".cache")).toAbsolutePath();
    }
}
