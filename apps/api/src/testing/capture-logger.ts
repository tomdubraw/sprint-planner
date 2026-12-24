/** Journal en mémoire : tout ce qui est écrit, sérialisé, pour vérifier ce qui n'y figure pas. */
export function captureLogger() {
  const lines: string[] = [];
  const write = (...args: unknown[]) => {
    lines.push(
      JSON.stringify(args, (_k, v) => (v instanceof Error ? `${v.name}:${v.message}` : v)),
    );
  };
  const logger: Record<string, unknown> = {
    level: "trace",
    fatal: write,
    error: write,
    warn: write,
    info: write,
    debug: write,
    trace: write,
    silent: () => {},
  };
  logger.child = () => logger;
  return { logger, lines };
}
