async function waitForServer() {
  const startupTimeoutMs = 20000;
  const retryIntervalMs = 200;
  const startedAt = Date.now();

  let lastError = null;

  while (Date.now() - startedAt < startupTimeoutMs) {
    if (
      serverProcess.exitCode !== null ||
      serverProcess.signalCode !== null
    ) {
      throw new Error(
        [
          "BalaBase server exited unexpectedly.",
          `Exit code: ${serverProcess.exitCode}`,
          `Signal: ${serverProcess.signalCode}`,
          "STDOUT:",
          output,
          "STDERR:",
          errors
        ].join("\n")
      );
    }

    try {
      const response = await fetch(
        `${BASE_URL}/health`,
        {
          signal: AbortSignal.timeout(1500)
        }
      );

      if (response.status === 200) {
        return response;
      }

      lastError = new Error(
        `Health endpoint returned HTTP ${response.status}`
      );
    } catch (error) {
      lastError = error;
    }

    await delay(retryIntervalMs);
  }

  throw new Error(
    [
      "BalaBase server failed to become ready.",
      `Address: ${BASE_URL}`,
      `Elapsed: ${Date.now() - startedAt}ms`,
      `Last error: ${lastError?.message ?? "Unknown"}`,
      "STDOUT:",
      output,
      "STDERR:",
      errors
    ].join("\n")
  );
}
