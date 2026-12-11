// Asking a connected assistant from Ridestack (lot 3, Ask Claude): MCP sampling
// (sampling/createMessage), where the assistant's client allows it. server.ts sets the way to
// reach its sessions; the SQL explorer asks through here without depending on the server.

export interface Sampled {
  text: string;
  client: string;
}

export interface Sampler {
  /** A connected assistant lets Ridestack ask it: its name, the preferred session first. */
  available(prefer?: string): string | null;
  ask(prompt: { system: string; user: string; maxTokens: number }, prefer?: string): Promise<Sampled>;
}

let sampler: Sampler | null = null;

export function setSampler(s: Sampler | null): void {
  sampler = s;
}

export function samplerOf(): Sampler | null {
  return sampler;
}
