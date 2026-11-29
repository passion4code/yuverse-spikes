// Fetching with byte accounting and an optional simulated slow connection.
// The simulation shares one bandwidth budget across parallel requests, like a real link.

export interface NetworkProfile {
  label: string;
  /** Bits per second; 0 means no simulation. */
  bps: number;
  latencyMs: number;
}
export const NETWORKS = {
  real: { label: 'Real network', bps: 0, latencyMs: 0 },
  '4g': { label: 'Simulated 4G (9 Mbps)', bps: 9e6, latencyMs: 80 },
  slow: { label: 'Simulated slow 3G (1.5 Mbps)', bps: 1.5e6, latencyMs: 300 },
} satisfies Record<string, NetworkProfile>;
export type NetworkId = keyof typeof NETWORKS;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Network {
  bytes = 0;
  private linkFreeAt = 0;
  readonly profile: NetworkProfile;
  constructor(profile: NetworkProfile) {
    this.profile = profile;
  }

  /** Wait as if `bytes` had to come down the simulated link. */
  async throttle(bytes: number): Promise<void> {
    const { bps, latencyMs } = this.profile;
    if (!bps) return;
    const now = performance.now();
    this.linkFreeAt = Math.max(now, this.linkFreeAt) + ((bytes * 8) / bps) * 1000;
    await sleep(this.linkFreeAt - now + latencyMs);
  }

  async fetchBytes(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    await this.throttle(buf.byteLength);
    this.bytes += buf.byteLength;
    return buf;
  }

  async fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const buf = await this.fetchBytes(url, signal);
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  }
}
