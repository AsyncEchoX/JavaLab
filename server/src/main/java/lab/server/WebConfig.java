package lab.server;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.file.Path;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.*;
import org.springframework.web.socket.config.annotation.*;

@Configuration
@EnableWebSocket
class WebConfig implements WebMvcConfigurer, WebSocketConfigurer {
    private final ExperimentSocket socket;

    WebConfig(ExperimentSocket socket) { this.socket = socket; }

    @Override public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(socket, "/events"); // Spring enforces same origin.
    }

    private static String directory(String prop, String fallback) {
        String uri = Path.of(System.getProperty(prop, fallback)).toAbsolutePath().toUri().toASCIIString();
        return uri.endsWith("/") ? uri : uri + "/";
    }

    @Override public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/recordings/**").addResourceLocations(directory("lab.recordings", "recordings"));
        registry.addResourceHandler("/**").addResourceLocations(directory("lab.ui", "dist"));
    }

    @Override public void addViewControllers(ViewControllerRegistry registry) {
        registry.addViewController("/").setViewName("forward:/index.html");
    }

    @Bean Filter localSessionFilter(SessionKey secret) {
        return (req, res, chain) -> {
            var request = (HttpServletRequest) req;
            var response = (HttpServletResponse) res;
            String host = "127.0.0.1:" + req.getLocalPort();
            String origin = request.getHeader("Origin");
            if (!host.equals(request.getHeader("Host")) || (origin != null && !("http://" + host).equals(origin))) {
                response.sendError(403);
                return;
            }
            response.setHeader("X-Content-Type-Options", "nosniff");
            response.setHeader("X-Frame-Options", "DENY");
            response.setHeader("Referrer-Policy", "no-referrer");
            response.setHeader("Content-Security-Policy",
                "default-src 'self'; connect-src 'self' ws://" + host +
                "; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;" +
                " font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
            String path = request.getServletPath();
            if (path.startsWith("/api/")) {
                response.setHeader("Cache-Control", "no-store");
                if (!secret.matches(request.getHeader("X-JavaLab-Session"))) {
                    response.sendError(401);
                    return;
                }
                if (request.getContentLengthLong() > 100_000 ||
                    ("PUT".equals(request.getMethod()) && request.getContentLengthLong() < 0)) {
                    response.sendError(413);
                    return;
                }
            }
            chain.doFilter(req, res);
        };
    }
}
