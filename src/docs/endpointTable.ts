import { endpoints, type EndpointDoc } from './openapi';

const asDocPath = (p: string): string => p.replace(/:(\w+)/g, '{$1}');

/** Markdown reference of every documented endpoint, generated from the same list that feeds the OpenAPI document. */
export function renderEndpointTable(list: EndpointDoc[] = endpoints): string {
  const byTag = new Map<string, EndpointDoc[]>();
  for (const e of list) byTag.set(e.tag, [...(byTag.get(e.tag) ?? []), e]);
  const out: string[] = [
    '# API endpoints',
    '',
    'Generated from `src/docs/openapi.ts` by `npm run docs:api`. Do not edit by hand: a test fails when this file is out of date.',
    'Interactive documentation is served at `/docs` and the OpenAPI document at `/docs.json`.',
    '',
    'There is no authentication, so there are no per-endpoint permissions. Every endpoint is open to any caller that can reach the API; restrict access at the network or gateway layer.',
    '',
  ];
  for (const [tag, rows] of byTag) {
    out.push(`## ${tag}`, '', '| Method | Path | Description |', '| --- | --- | --- |');
    for (const e of rows) out.push(`| ${e.method.toUpperCase()} | \`${asDocPath(e.path)}\` | ${e.summary} |`);
    out.push('');
  }
  return `${out.join('\n')}\n`;
}
