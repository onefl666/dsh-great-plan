/** Strict offline files for optional controlled comparisons and explicit pricing. */
import fs from 'node:fs';
import path from 'node:path';

function object(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
}
function keys(value, allowed, label) {
  object(value, label);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${label} has unknown key ${JSON.stringify(key)}`);
}
function string(value, label, nullable = false) {
  if (nullable && value === null) return;
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} must be a nonempty string${nullable ? ' or null' : ''}`);
}
function integer(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`${label} must be an integer >= ${minimum}`);
}
function optional(value, key, validate) {
  if (Object.hasOwn(value, key)) validate(value[key], key);
}

export function validateComparison(value) {
  keys(value, ['schemaVersion', 'variant', 'compatibility', 'source'], 'comparison');
  if (value.schemaVersion !== 1) throw new Error('comparison.schemaVersion must equal 1');
  optional(value, 'variant', item => string(item, 'comparison.variant'));
  optional(value, 'source', source => {
    keys(source, ['pluginHead', 'promptSha256'], 'comparison.source');
    for (const key of Object.keys(source)) string(source[key], `comparison.source.${key}`, true);
  });
  optional(value, 'compatibility', compatibility => {
    keys(compatibility, ['model', 'runtime', 'toolRoster', 'config', 'delegationPolicy'], 'comparison.compatibility');
    optional(compatibility, 'model', model => {
      if (model === null) return;
      keys(model, ['provider', 'model', 'reasoningEffort', 'maxTokens'], 'compatibility.model');
      for (const key of ['provider', 'model']) optional(model, key, item => string(item, `compatibility.model.${key}`));
      optional(model, 'reasoningEffort', item => string(item, 'compatibility.model.reasoningEffort', true));
      optional(model, 'maxTokens', item => integer(item, 'compatibility.model.maxTokens', 1));
    });
    optional(compatibility, 'runtime', runtime => {
      if (runtime === null) return;
      keys(runtime, ['appVersion', 'node', 'platform'], 'compatibility.runtime');
      for (const key of Object.keys(runtime)) string(runtime[key], `compatibility.runtime.${key}`, true);
    });
    optional(compatibility, 'toolRoster', tools => {
      if (tools === null) return;
      if (!Array.isArray(tools)) throw new Error('compatibility.toolRoster must be an array or null');
      for (const tool of tools) string(tool, 'compatibility.toolRoster item');
      if (new Set(tools).size !== tools.length) throw new Error('compatibility.toolRoster must have unique names');
    });
    optional(compatibility, 'config', config => { if (config !== null) object(config, 'compatibility.config'); });
    optional(compatibility, 'delegationPolicy', policy => {
      if (policy === null) return;
      keys(policy, ['parallelExplorers', 'planners'], 'compatibility.delegationPolicy');
      for (const key of Object.keys(policy)) integer(policy[key], `compatibility.delegationPolicy.${key}`);
    });
  });
  return value;
}

function validatePrices(prices, label) {
  keys(prices, ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'currency'], label);
  for (const key of Object.keys(prices)) {
    if (key === 'currency') string(prices[key], `${label}.currency`);
    else if (prices[key] !== null && !(typeof prices[key] === 'number' && Number.isFinite(prices[key]) && prices[key] >= 0)) throw new Error(`${label}.${key} must be a nonnegative finite number or null`);
  }
}
export function validatePriceFile(value) {
  keys(value, ['schemaVersion', 'currency', 'prices', 'simulatorPrices'], 'prices file');
  if (value.schemaVersion !== 1) throw new Error('prices schemaVersion must equal 1');
  optional(value, 'currency', item => string(item, 'prices currency'));
  optional(value, 'prices', prices => {
    object(prices, 'prices');
    for (const [route, buckets] of Object.entries(prices)) {
      const slash = route.indexOf('/');
      if (slash <= 0 || slash === route.length - 1 || /\s/.test(route)) throw new Error(`prices route ${JSON.stringify(route)} must be provider/model`);
      validatePrices(buckets, `prices[${JSON.stringify(route)}]`);
    }
  });
  optional(value, 'simulatorPrices', prices => validatePrices(prices, 'simulatorPrices'));
  return value;
}

function readFile(file, label, validate) {
  try {
    string(file, label);
    return validate(JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')));
  } catch (error) {
    throw new Error(`${label} ${JSON.stringify(file)} failed validation — ${error.message}`);
  }
}
export function readRunInputFiles(options = {}) {
  const result = {};
  if (options['comparison-file'] !== undefined) result.comparison = readFile(options['comparison-file'], '--comparison-file', validateComparison);
  if (options['prices-file'] !== undefined) {
    const { schemaVersion, ...prices } = readFile(options['prices-file'], '--prices-file', validatePriceFile);
    Object.assign(result, prices);
  }
  return result;
}
