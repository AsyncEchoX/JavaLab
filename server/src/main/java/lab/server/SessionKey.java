package lab.server;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.stereotype.Component;

@Component
final class SessionKey {
    private final byte[] value;

    SessionKey() {
        this(System.getenv("JAVALAB_SESSION"));
    }

    SessionKey(String input) {
        if (input == null || input.length() < 32) throw new IllegalStateException("请通过 JavaLab 桌面端或开发启动脚本运行服务");
        value = input.getBytes(StandardCharsets.UTF_8);
    }

    boolean matches(String input) {
        return input != null && input.length() <= 256 &&
            MessageDigest.isEqual(value, input.getBytes(StandardCharsets.UTF_8));
    }
}
