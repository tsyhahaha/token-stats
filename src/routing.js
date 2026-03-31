import { wildcardMatch } from "./utils.js";

export function detectProtocol(req, url) {
  if (url.searchParams.get("protocol") === "anthropic_compat") {
    return "anthropic_compat";
  }
  if (url.pathname.startsWith("/v1/messages")) {
    return "anthropic_compat";
  }
  if (req.headers["anthropic-version"]) {
    return "anthropic_compat";
  }
  return "openai_compat";
}

export function resolveUpstream(store, clientKey, protocol, requestedModel) {
  if (!clientKey.enabled) {
    throw new Error("client_key_disabled");
  }

  const rules = store.listRoutingRulesForClientKey(clientKey.id, protocol);
  for (const rule of rules) {
    if (wildcardMatch(rule.model_pattern, requestedModel || "")) {
      const upstream = store.getUpstreamById(rule.upstream_id);
      if (upstream && upstream.enabled) {
        return {
          upstream,
          routedModel: rule.upstream_model || requestedModel,
          rule,
        };
      }
    }
  }

  if (clientKey.default_upstream_id) {
    const upstream = store.getUpstreamById(clientKey.default_upstream_id);
    if (upstream && upstream.enabled && upstream.protocol === protocol) {
      return {
        upstream,
        routedModel: requestedModel,
        rule: null,
      };
    }
  }

  throw new Error("no_matching_upstream");
}

export function listAdvertisedModels(store, clientKey, protocol) {
  const rules = store.listRoutingRulesForClientKey(clientKey.id, protocol);
  const modelMap = new Map();

  if (clientKey.default_upstream_id) {
    const upstream = store.getUpstreamById(clientKey.default_upstream_id);
    if (upstream && upstream.protocol === protocol && upstream.enabled) {
      for (const model of upstream.models || []) {
        modelMap.set(model, {
          id: model,
          protocol,
          upstream_name: upstream.name,
        });
      }
    }
  }

  for (const rule of rules) {
    const upstream = store.getUpstreamById(rule.upstream_id);
    if (!upstream || !upstream.enabled) {
      continue;
    }

    if (!rule.model_pattern.includes("*")) {
      modelMap.set(rule.model_pattern, {
        id: rule.model_pattern,
        protocol,
        upstream_name: upstream.name,
      });
    } else {
      for (const model of upstream.models || []) {
        if (wildcardMatch(rule.model_pattern, model)) {
          modelMap.set(model, {
            id: model,
            protocol,
            upstream_name: upstream.name,
          });
        }
      }
    }
  }

  return Array.from(modelMap.values()).sort((a, b) => a.id.localeCompare(b.id));
}
