import { z } from 'zod/v4';
import type { BibleRepo } from './data/repo.ts';
import { hint } from './domain/errors.ts';
import { explainMorphology } from './tools/explain-morphology.ts';
import { findOccurrences } from './tools/find-occurrences.ts';
import { getOriginal } from './tools/get-original.ts';
import { getTranslation } from './tools/get-translation.ts';
import { lookupStrong } from './tools/lookup-strong.ts';
import type { Tool } from './tools/shared.ts';

/** The prefix of every endpoint; a breaking change of the answers gets a new version. */
export const API_PREFIX = '/api/v1/';

/** The data comes from a pinned revision and changes only with a new deployment. */
const CACHE_CONTROL = 'public, max-age=86400';

/** Query parameters that are not strings: numbers and booleans. */
type ParamTypes = { readonly numbers?: readonly string[]; readonly booleans?: readonly string[] };

type Outcome =
  | { readonly kind: 'invalid'; readonly message: string }
  | { readonly kind: 'done'; readonly result: ReturnType<Tool<z.ZodObject>['evaluate']> };

type Endpoint = ParamTypes & {
  /** Validates the arguments against the tool's input schema, then runs the tool; throws on unexpected errors. */
  readonly run: (args: Record<string, unknown>, repo: BibleRepo) => Outcome;
};

const endpoint = <In extends z.ZodObject>(tool: Tool<In>, types: ParamTypes = {}): Endpoint => ({
  ...types,
  run: (raw, repo) => {
    const args = tool.input.safeParse(raw);
    return args.success
      ? { kind: 'done', result: tool.evaluate(args.data, repo) }
      : { kind: 'invalid', message: z.prettifyError(args.error) };
  },
});

/** Endpoints by name; each takes the arguments of its tool as query parameters and answers its structured result. */
const ENDPOINTS: ReadonlyMap<string, Endpoint> = new Map<string, Endpoint>([
  ['translation', endpoint(getTranslation)],
  ['original', endpoint(getOriginal, { booleans: ['morphology'] })],
  ['strong', endpoint(lookupStrong)],
  ['morphology', endpoint(explainMorphology)],
  ['occurrences', endpoint(findOccurrences, { numbers: ['limit'] })],
]);

const json = (body: unknown, status: number, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers });

const argsOf = (params: URLSearchParams, types: ParamTypes): Record<string, unknown> => {
  const args: Record<string, unknown> = {};
  for (const [key, value] of params) {
    if (types.numbers?.includes(key) === true) args[key] = value.trim() === '' ? Number.NaN : Number(value);
    // Anything else stays a string, so the schema rejects it instead of reading it as false.
    else if (types.booleans?.includes(key) === true)
      args[key] =
        value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value;
    else args[key] = value;
  }
  return args;
};

/**
 * Plain JSON over HTTP for clients that are not MCP clients: `GET /api/v1/<endpoint>?<tool arguments>`.
 * Returns null for a path outside `/api/`, so the caller can try its other routes.
 */
export const createApi =
  (repo: BibleRepo) =>
  (request: Request): Response | null => {
    const { pathname, searchParams } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return null;
    const target = pathname.startsWith(API_PREFIX)
      ? ENDPOINTS.get(pathname.slice(API_PREFIX.length))
      : undefined;
    if (target === undefined) return json({ error: 'not_found', message: `No endpoint ${pathname}` }, 404);
    if (request.method !== 'GET') {
      return json({ error: 'method_not_allowed', message: 'Use GET' }, 405, { Allow: 'GET' });
    }

    try {
      const outcome = target.run(argsOf(searchParams, target), repo);
      if (outcome.kind === 'invalid')
        return json({ error: 'invalid_arguments', message: outcome.message }, 400);
      const { result } = outcome;
      if (!result.ok) return json({ error: result.error.kind, message: hint(result.error) }, 400);
      return json(result.value.structured ?? { text: result.value.text }, 200, {
        'Cache-Control': CACHE_CONTROL,
      });
    } catch (e) {
      console.error(e);
      return json({ error: 'internal', message: 'Internal error; the server log has details.' }, 500);
    }
  };
