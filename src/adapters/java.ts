import type { PipelineConfig, TestCase } from "../types.js";
import type { GeneratedFile, TestAdapter } from "./types.js";

function javaString(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, (character) =>
      `\\${character.charCodeAt(0).toString(8).padStart(3, "0")}`);
  return `"${escaped}"`;
}

export class JavaAdapter implements TestAdapter {
  readonly id = "java" as const;

  generate(cases: TestCase[], config: PipelineConfig): GeneratedFile[] {
    const caseRows = cases.map((apiCase) =>
      `      new ApiCase(${javaString(apiCase.name)}, ${javaString(apiCase.path)}, ${javaString(apiCase.method)}, ` +
      `${javaString(apiCase.auth)}, ${javaString(apiCase.tokenEnv ?? "")}, ${apiCase.expectedStatus})`
    ).join(",\n");
    const allowedHosts = config.target.allowedHosts.map(javaString).join(", ");
    const source = `package generated;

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
${caseRows}
  );
  private static final Set<String> ALLOWED_HOSTS = Set.of(${allowedHosts});
  private static final int MAX_REQUESTS = ${config.target.maxRequests};
  private static final long INTERVAL_MS = ${Math.ceil(60000 / config.target.requestsPerMinute)};
  private static final int TIMEOUT_MS = ${config.target.timeoutMs};
  private static final String DEFAULT_BASE_URL = ${javaString(config.target.baseUrl)};
  private static final String DEFAULT_ENVIRONMENT = ${javaString(config.target.environment)};
  private static final boolean LIVE_EXECUTION_ENABLED = ${config.target.allowLiveExecution};

  private static String normalizeHost(String host) {
    return host.toLowerCase().replaceAll("^\\\\[|\\\\]$", "");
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
`;
    return [{ fileName: "GeneratedApiTests.java", contents: source }];
  }
}
