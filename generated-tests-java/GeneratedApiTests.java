package generated;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class GeneratedApiTests {
  private record ApiCase(String name, String path, String method, String auth, String tokenEnv, int expectedStatus) {}

  private static final List<ApiCase> CASES = List.of(
      new ApiCase("listPets anonymous", "/pets", "GET", "anonymous", "", 200),
      new ApiCase("listPets limit=1 anonymous", "/pets?limit=1", "GET", "anonymous", "", 200),
      new ApiCase("listPets limit=50 anonymous", "/pets?limit=50", "GET", "anonymous", "", 200),
      new ApiCase("listPets limit=51 anonymous", "/pets?limit=51", "GET", "anonymous", "", 400),
      new ApiCase("getPet anonymous", "/pets/demo-pet", "GET", "anonymous", "", 200)
  );
  private static final Set<String> ALLOWED_HOSTS = Set.of("127.0.0.1");
  private static final int MAX_REQUESTS = 20;
  private static final long INTERVAL_MS = 6000;
  private static final int TIMEOUT_MS = 3000;
  private static final String DEFAULT_BASE_URL = "http://127.0.0.1:8080";
  private static final String DEFAULT_ENVIRONMENT = "local";
  private static final boolean LIVE_EXECUTION_ENABLED = false;

  private static String normalizeHost(String host) {
    return host.toLowerCase().replaceAll("^\\[|\\]$", "");
  }

  @Test
  void generatedAuthorizedReadOnlyCases() throws Exception {
    assertTrue(LIVE_EXECUTION_ENABLED && "YES".equals(System.getenv("API_TEST_LIVE_CONFIRM")),
        "live tests require target.allowLiveExecution=true and API_TEST_LIVE_CONFIRM=YES");
    assertTrue(CASES.size() <= MAX_REQUESTS, "case count exceeds the configured request cap");
    String environment = System.getenv().getOrDefault("API_ENVIRONMENT", DEFAULT_ENVIRONMENT);
    assertTrue(Set.of("local", "test", "staging").contains(environment), "environment must be local, test, or staging");
    assertEquals(DEFAULT_ENVIRONMENT, environment, "environment must match the generated target");
    URI base = URI.create(System.getenv().getOrDefault("API_BASE_URL", DEFAULT_BASE_URL));
    URI defaultBase = URI.create(DEFAULT_BASE_URL);
    assertEquals(defaultBase.getScheme(), base.getScheme(), "target scheme must match the generated configuration");
    assertEquals(defaultBase.getAuthority(), base.getAuthority(), "target authority must match the generated configuration");
    assertTrue(base.getUserInfo() == null && base.getQuery() == null && base.getFragment() == null,
        "target URL contains forbidden components");
    String host = normalizeHost(base.getHost());
    assertTrue(ALLOWED_HOSTS.stream().map(GeneratedApiTests::normalizeHost).anyMatch(host::equals),
        "target host is not allowlisted");
    assertTrue("https".equalsIgnoreCase(base.getScheme()) ||
        ("local".equals(environment) && "http".equalsIgnoreCase(base.getScheme()) &&
         Set.of("localhost", "127.0.0.1", "::1").contains(host)), "target must use HTTPS except local loopback");
    HttpClient client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofMillis(TIMEOUT_MS))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build();

    for (int index = 0; index < CASES.size(); index++) {
      ApiCase apiCase = CASES.get(index);
      if (index > 0) Thread.sleep(INTERVAL_MS);
      assertTrue(Set.of("GET", "HEAD", "OPTIONS").contains(apiCase.method()), "only read-only methods are allowed");
      assertTrue(apiCase.path().startsWith("/") && !apiCase.path().startsWith("//"), "unsafe API path");
      URI requestUri = base.resolve(apiCase.path());
      assertEquals(base.getScheme(), requestUri.getScheme(), "request must remain on the configured scheme");
      assertEquals(base.getAuthority(), requestUri.getAuthority(), "request must remain on the configured authority");
      HttpRequest.Builder request = HttpRequest.newBuilder(requestUri).timeout(Duration.ofMillis(TIMEOUT_MS))
          .method(apiCase.method(), HttpRequest.BodyPublishers.noBody());
      if ("bearer".equals(apiCase.auth())) {
        String token = System.getenv(apiCase.tokenEnv());
        assertTrue(token != null && !token.isBlank(), "required bearer-token environment variable is missing");
        request.header("Authorization", "Bearer " + token);
      }
      HttpResponse<Void> response = client.send(request.build(), HttpResponse.BodyHandlers.discarding());
      assertEquals(apiCase.expectedStatus(), response.statusCode(), apiCase.name());
    }
  }
}
