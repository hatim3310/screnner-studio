export interface E2EViewport {
  readonly width: number;
  readonly height: number;
}

export interface E2EConfig {
  readonly chromiumArgs: readonly string[];
  readonly headless: boolean;
  readonly timeouts: {
    readonly serverStartMs: number;
    readonly navigationMs: number;
    readonly captureMs: number;
    readonly actionMs: number;
    readonly pollIntervalMs: number;
  };
  readonly viewports: {
    readonly mobile: E2EViewport;
    readonly tablet: E2EViewport;
    readonly desktop: E2EViewport;
  };
  readonly retryPortAttempts: number;
  readonly wcagContrastMin: number;
  readonly devClientPort: number;
}

export const E2E_CONFIG: E2EConfig = {
  chromiumArgs: ['--no-sandbox', '--disable-dev-shm-usage'],
  headless: true,
  timeouts: {
    serverStartMs: 25_000,
    navigationMs: 20_000,
    captureMs: 60_000,
    actionMs: 12_000,
    pollIntervalMs: 250,
  },
  viewports: {
    mobile: { width: 375, height: 812 },
    tablet: { width: 768, height: 1024 },
    desktop: { width: 1440, height: 900 },
  },
  retryPortAttempts: 4,
  wcagContrastMin: 4.5,
  devClientPort: 5173,
};
