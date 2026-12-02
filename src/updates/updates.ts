import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';

/** A published release of the project, as the panel shows it. */
export interface Release {
  /** Without the leading `v`: `1.4.0`. */
  version: string;
  /** The release page on GitHub, built here (never taken from the answer). */
  url: string;
  publishedAt?: string;
  /** The release notes, as plain text, cut at 2000 characters. */
  notes?: string;
}

export interface VersionInfo {
  /** The version running: `version` in package.json. */
  current: string;
  /** The git commit of the build (GIT_SHA), when the image has it. */
  commit?: string;
  /** Whether this installation asks GitHub for new releases (`UPDATE_CHECK`). */
  checking: boolean;
  /** The newest published release, once one is known. */
  latest?: Release;
  updateAvailable: boolean;
  /** When GitHub last answered. */
  checkedAt?: string;
}

/** The version in package.json: next to `src/` when running from source, next to `dist/` in the image. */
export function installedVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const VERSION = installedVersion();

interface Parsed {
  core: [number, number, number];
  pre: string[];
}

/** `1.4.0`, `v1.4.0` or `1.4.0-rc.1`; anything else is not a version. */
export function parseVersion(text: string): Parsed | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!m) return undefined;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** Semantic Versioning order: a pre-release (`1.0.0-rc.1`) comes before its release (`1.0.0`). */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! < y.core[i]! ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export interface UpdateCheckerOptions {
  /** `owner/name` of the GitHub repository whose releases are followed. Without it, nothing is checked. */
  repo?: string;
  current?: string;
  commit?: string;
  intervalMs?: number;
  /** For tests. */
  fetch?: typeof fetch;
}

/**
 * Knows the newest published release, asking GitHub at start and every few hours. Only the version running and
 * a generic user agent leave the server: nothing about the installation. A failed check keeps the last answer.
 */
export class UpdateChecker {
  private readonly logger = new Logger('RelayoSim');
  private readonly current: string;
  private latest: Release | undefined;
  private checkedAt: Date | undefined;
  private failing = false;
  private announced: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly options: UpdateCheckerOptions = {}) {
    this.current = options.current ?? VERSION;
  }

  get enabled(): boolean {
    return !!this.options.repo;
  }

  onApplicationBootstrap(): void {
    this.start();
  }

  onApplicationShutdown(): void {
    this.stop();
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), this.options.intervalMs ?? 6 * 3_600_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Asks GitHub for the latest release. Never throws: the panel must not break because GitHub is down. */
  async check(): Promise<void> {
    const repo = this.options.repo;
    if (!repo) return;
    try {
      const response = await (this.options.fetch ?? fetch)(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': `relayo-sim/${this.current}`, 'x-github-api-version': '2022-11-28' },
        signal: AbortSignal.timeout(10_000),
      });
      // No release published yet.
      if (response.status === 404) {
        this.latest = undefined;
      } else if (!response.ok) {
        throw new Error(`GitHub answered ${response.status}`);
      } else {
        this.latest = this.release(repo, (await response.json()) as Record<string, unknown>);
      }
      this.checkedAt = new Date();
      this.failing = false;
      this.announce();
    } catch (error) {
      // Once per outage: an installation without internet would otherwise log it every few hours.
      if (!this.failing) this.logger.warn(`Could not check for a new version (UPDATE_CHECK=false turns this off): ${(error as Error).message}`);
      this.failing = true;
    }
  }

  info(): VersionInfo {
    const latest = this.latest;
    return {
      current: this.current,
      ...(this.options.commit && { commit: this.options.commit }),
      checking: this.enabled,
      ...(latest && { latest }),
      updateAvailable: !!latest && compareVersions(latest.version, this.current) > 0,
      ...(this.checkedAt && { checkedAt: this.checkedAt.toISOString() }),
    };
  }

  private release(repo: string, body: Record<string, unknown>): Release | undefined {
    const tag = typeof body.tag_name === 'string' ? body.tag_name : '';
    if (body.draft === true || body.prerelease === true || !parseVersion(tag)) return undefined;
    return {
      version: tag.replace(/^v/, ''),
      url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
      ...(typeof body.published_at === 'string' && { publishedAt: body.published_at }),
      ...(typeof body.body === 'string' && body.body.trim() && { notes: body.body.trim().slice(0, 2000) }),
    };
  }

  /** One line in the log per new version: what an operator reading it at deploy time wants to know. */
  private announce(): void {
    const info = this.info();
    if (!info.updateAvailable || this.announced === info.latest!.version) return;
    this.announced = info.latest!.version;
    this.logger.log(`A new version is available: ${info.latest!.version} (running ${info.current}). ${info.latest!.url}`);
  }
}
