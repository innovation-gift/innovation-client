export type BuildInfo = {
  client: string;
  engine: string;
  plugins: string;
  innobot?: string;
  online?: string;
};

export function isBuildTag(value: unknown): value is string {
  return (
    typeof value === "string" && /^\d+\.\d+\.\d+\+(?:[a-f0-9]{10,64}(?:-dirty)?|unknown)$/.test(value)
  );
}
