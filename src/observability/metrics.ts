type Labels = Record<string, string | number>;

const labelKey = (labels: Labels): string =>
  Object.keys(labels)
    .sort()
    .map((k) => `${k}="${String(labels[k]).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`)
    .join(',');

export class Counter {
  readonly values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string) {}
  inc(labels: Labels = {}, by = 1): void {
    const key = labelKey(labels);
    this.values.set(key, (this.values.get(key) ?? 0) + by);
  }
  get(labels: Labels = {}): number {
    return this.values.get(labelKey(labels)) ?? 0;
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const [key, v] of this.values) lines.push(`${this.name}${key ? `{${key}}` : ''} ${v}`);
    return lines;
  }
}

export class Histogram {
  private readonly series = new Map<string, { buckets: number[]; sum: number; count: number }>();
  constructor(readonly name: string, readonly help: string, readonly bounds: number[]) {}
  observe(labels: Labels, value: number): void {
    const key = labelKey(labels);
    const s = this.series.get(key) ?? { buckets: this.bounds.map(() => 0), sum: 0, count: 0 };
    this.bounds.forEach((b, i) => {
      if (value <= b) s.buckets[i] = (s.buckets[i] ?? 0) + 1;
    });
    s.sum += value;
    s.count += 1;
    this.series.set(key, s);
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const [key, s] of this.series) {
      const sep = key ? `${key},` : '';
      this.bounds.forEach((b, i) => lines.push(`${this.name}_bucket{${sep}le="${b}"} ${s.buckets[i]}`));
      lines.push(`${this.name}_bucket{${sep}le="+Inf"} ${s.count}`);
      lines.push(`${this.name}_sum${key ? `{${key}}` : ''} ${s.sum}`);
      lines.push(`${this.name}_count${key ? `{${key}}` : ''} ${s.count}`);
    }
    return lines;
  }
}

export const metrics = {
  httpRequests: new Counter('http_requests_total', 'HTTP requests by method, route and status'),
  httpDuration: new Histogram('http_request_duration_seconds', 'HTTP request duration', [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]),
  httpTimeouts: new Counter('http_request_timeouts_total', 'Requests answered with 503 because they exceeded the timeout'),
  movements: new Counter('inventory_movements_total', 'Ledger rows written, by movement type'),
  movementRejections: new Counter('inventory_movement_rejections_total', 'Movements refused, by reason'),
  idempotentReplays: new Counter('idempotent_replays_total', 'Requests answered from a stored idempotent response'),
  outboxDeliveries: new Counter('outbox_deliveries_total', 'Outbox delivery attempts by result'),
  jobRuns: new Counter('background_job_runs_total', 'Background job runs by job and result'),
  reconciliationMismatches: new Counter('inventory_reconciliation_mismatches_total', 'Inventory rows found out of balance with the ledger'),
};

/** Gauges are computed at scrape time and passed in. */
export function renderMetrics(gauges: { name: string; help: string; value: number }[]): string {
  const lines: string[] = [];
  for (const m of Object.values(metrics)) lines.push(...m.render());
  for (const g of gauges) lines.push(`# HELP ${g.name} ${g.help}`, `# TYPE ${g.name} gauge`, `${g.name} ${g.value}`);
  const mem = process.memoryUsage();
  lines.push('# TYPE process_resident_memory_bytes gauge', `process_resident_memory_bytes ${mem.rss}`);
  lines.push('# TYPE process_uptime_seconds gauge', `process_uptime_seconds ${Math.round(process.uptime())}`);
  return `${lines.join('\n')}\n`;
}

export const normalizeRoute = (url: string): string =>
  url
    .split('?')[0]!
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/(barcode|by-code)\/[^/]+/, '/$1/:code');
