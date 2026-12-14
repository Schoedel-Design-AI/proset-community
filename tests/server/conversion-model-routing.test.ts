import assert from "node:assert/strict";
import test from "node:test";

import {
  getConversionModelClass,
  getConfiguredConversionModelCatalog,
  migrateModelPreferences,
  resolveConversionModelId,
  resolveConversionModelRoute,
  resolveConversionModelRouteChain,
  CLASS_MODEL_CATALOG,
  type UserConversionModelPreferences,
} from "../../server/conversion-model-routing";

const DEDICATED_MODEL_ENV = [
  // Ollama Cloud (the active conversion source)
  "AI_OLLAMA_API_KEY",
  "OLLAMA_API_KEY",
  "AI_OLLAMA_BASE_URL",
  "AI_OLLAMA_MODEL",
  "AI_OLLAMA_GPT_OSS_20B_MODEL",
  "AI_OLLAMA_GPT_OSS_120B_MODEL",
  "AI_OLLAMA_DEEPSEEK_V4_PRO_MODEL",
  "AI_OLLAMA_GLM_5_3_MODEL",
  "AI_OLLAMA_KIMI_K3_MODEL",
  // Dormant provider lanes — machines stay, catalog no longer references them
  "AI_QWEN_BASE_URL",
  "QWEN_BASE_URL",
  "AI_DEEPSEEK_BASE_URL",
  "DEEPSEEK_BASE_URL",
  "AI_DEEPSEEK_API_KEY",
  "DEEPSEEK_API_KEY",
  "AI_DEEPSEEK_FLASH_MODEL",
  "AI_DEEPSEEK_PRO_MODEL",
  "GROQ_API_KEY",
  "GROQ_BASE_URL",
  "GROQ_MODEL",
  "GROQ_ADVANCED_MODEL",
  "AI_FIREWORKS_BASE_URL",
  "FIREWORKS_BASE_URL",
  "AI_FIREWORKS_API_KEY",
  "FIREWORKS_API_KEY",
  "AI_FIREWORKS_MODEL",
  "FIREWORKS_MODEL",
  "OPENAI_API_KEY",
  "PROSET_OPENAI_API_KEY",
  "AI_INTEGRATIONS_OPENAI_API_KEY",
  "AI_INTEGRATIONS_OPENAI_BASE_URL",
  "OPENAI_BASE_URL",
  "AI_ANTHROPIC_API_KEY",
  "ANTHROPIC_API_KEY",
  "AI_ANTHROPIC_BASE_URL",
  "AI_QWEN_MODEL",
  "QWEN_MODEL",
];

function withoutDedicatedModelEnv(run: () => void) {
  const previous = Object.fromEntries(DEDICATED_MODEL_ENV.map((key) => [key, process.env[key]]));
  for (const key of DEDICATED_MODEL_ENV) delete process.env[key];
  try {
    run();
  } finally {
    for (const key of DEDICATED_MODEL_ENV) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("academic conversions end in the terminal Ollama-lane fallback (never a retired vendor lane)", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("prompt");

    assert.equal(chain.bucket, "academic");
    const terminal = chain.routes[chain.routes.length - 1];
    assert.equal(terminal.provider, "ollama");
    assert.equal(terminal.model, "gemma4:latest");
    assert.equal(terminal.reason, "terminal_open_default_fallback");
  });
});

test("intermediate conversions keep the terminal Ollama-lane fallback on the cheap Gemma 4 lane", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("email");

    assert.equal(chain.bucket, "intermediate");
    const terminal = chain.routes[chain.routes.length - 1];
    assert.equal(terminal.provider, "ollama");
    assert.equal(terminal.model, "gemma4:latest");
    assert.equal(terminal.reason, "terminal_open_default_fallback");
  });
});

test("terminal fallback never lands on another vendor even with every dormant key funded", () => {
  withoutDedicatedModelEnv(() => {
    process.env.AI_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
    process.env.AI_DEEPSEEK_API_KEY = "test-deepseek-key";
    process.env.GROQ_API_KEY = "test-groq-key";
    process.env.AI_FIREWORKS_API_KEY = "test-fireworks-key";
    process.env.OPENAI_API_KEY = "test-openai-key";

    for (const type of ["email", "prompt", "summary", "academic_research", "saints_devotional_prayer"]) {
      const chain = resolveConversionModelRouteChain(type);
      const terminal = chain.routes[chain.routes.length - 1];
      assert.equal(terminal.provider, "ollama", `${type} terminal fallback must ride ollama`);
      assert.ok(
        terminal.model === "gemma4:latest" || terminal.model === "glm-5.3:latest",
        `${type} terminal must stay on a non-GPT Ollama open lane`,
      );
    }
  });
});

test("the catalog serves ONLY the five Ollama lanes (single payment source)", () => {
  withoutDedicatedModelEnv(() => {
    process.env.AI_OLLAMA_API_KEY = "test-ollama-key";
    process.env.AI_DEEPSEEK_API_KEY = "test-deepseek-key";
    process.env.GROQ_API_KEY = "test-groq-key";
    process.env.AI_FIREWORKS_API_KEY = "test-fireworks-key";
    process.env.OPENAI_API_KEY = "test-openai-key";

    const catalog = getConfiguredConversionModelCatalog();
    const configured = [...catalog.regular, ...catalog.advanced, ...Object.values(catalog.classes).flat()];
    assert.ok(configured.length > 0, "configured catalog must include the ollama lanes");
    assert.ok(
      configured.every((option) => option.provider === "ollama"),
      "retired provider lanes (deepseek/groq/fireworks/openai) must not appear in the catalog",
    );
  });
});

test("ollama lane serves the per-class primaries with their exact served strings", () => {
  withoutDedicatedModelEnv(() => {
    process.env.AI_OLLAMA_API_KEY = "test-ollama-key";

    const simple = resolveConversionModelRouteChain("summary");
    assert.equal(simple.routes[0].selectedModelId, "gemma4");
    assert.equal(simple.routes[0].provider, "ollama");
    assert.equal(simple.routes[0].model, "gemma4:latest");

    const intermediate = resolveConversionModelRouteChain("email");
    assert.equal(intermediate.routes[0].selectedModelId, "mimo_v2_6_pro");
    assert.equal(intermediate.routes[0].model, "mimo-v2.6-pro:latest");

    const academic = resolveConversionModelRouteChain("prompt");
    assert.equal(academic.routes[0].selectedModelId, "kimi_k3");
    assert.equal(academic.routes[0].model, "kimi-k3:latest");
  });
});

test("intermediate chain runs the surveyed top-5 class routes, then the terminal fallback", () => {
  withoutDedicatedModelEnv(() => {
    process.env.AI_OLLAMA_API_KEY = "test-ollama-key";

    const chain = resolveConversionModelRouteChain("email");
    assert.deepEqual(
      chain.routes.map(({ provider, model }) => ({ provider, model })),
      [
        { provider: "ollama", model: "mimo-v2.6-pro:latest" },
        { provider: "ollama", model: "gemma4:latest" },
        { provider: "ollama", model: "minimax-m3.1-flash:latest" },
        { provider: "ollama", model: "mimo-v2.6-flash:latest" },
        { provider: "ollama", model: "nemotron-3-super:latest" },
        { provider: "ollama", model: "gemma4:latest" }, // terminal open-lane fallback
      ],
    );
  });
});

test("academic chain keeps the Ollama terminal fallback behind the surveyed top-5", () => {
  withoutDedicatedModelEnv(() => {
    process.env.AI_OLLAMA_API_KEY = "test-ollama-key";

    const chain = resolveConversionModelRouteChain("prompt");
    assert.deepEqual(
      chain.routes.map(({ provider, model }) => ({ provider, model })),
      [
        { provider: "ollama", model: "kimi-k3:latest" },
        { provider: "ollama", model: "kimi-k3.1-pro:latest" },
        { provider: "ollama", model: "deepseek-v4-pro:latest" },
        { provider: "ollama", model: "glm-5.3:latest" },
        { provider: "ollama", model: "muse-spark-open:latest" },
        { provider: "ollama", model: "gemma4:latest" }, // terminal open-lane fallback (glm-5.3 rides the academic_research type only)
      ],
    );
    assert.deepEqual(
      resolveConversionModelRoute("prompt"),
      chain.routes[0],
    );
  });
});

test("class catalogs match the surveyed top-5 with Beam at its listed Simple spot", () => {
  withoutDedicatedModelEnv(() => {
    assert.deepEqual(CLASS_MODEL_CATALOG.simple, [
      "gemma4", "mimo_v2_6_flash", "beam", "minimax_m3_1_flash", "nemotron_3_super",
    ]);
    assert.deepEqual(CLASS_MODEL_CATALOG.intermediate, [
      "mimo_v2_6_pro", "gemma4", "minimax_m3_1_flash", "mimo_v2_6_flash", "nemotron_3_super",
    ]);
    assert.deepEqual(CLASS_MODEL_CATALOG.advanced, [
      "deepseek_v4_pro", "glm_5_3", "muse_spark_open", "hy4", "kimi_k3",
    ]);
    assert.deepEqual(CLASS_MODEL_CATALOG.academic, [
      "kimi_k3", "kimi_k3_1_pro", "deepseek_v4_pro", "glm_5_3", "muse_spark_open",
    ]);
    assert.deepEqual(CLASS_MODEL_CATALOG.saint, [
      "gemma4", "mimo_v2_6_pro", "deepseek_v4_pro", "glm_5_3", "kimi_k3",
    ]);
    assert.equal(resolveConversionModelRouteChain("todo_list").routes[0].model, "gemma4:latest");
  });
});

test("every class route carries its own selectedModelId for per-route billing", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("email");
    const classRoutes = chain.routes.slice(0, 5);
    assert.ok(classRoutes.every((r) => !!r.selectedModelId), "class routes must be billed by their own model");
    assert.equal(chain.routes[chain.routes.length - 1].selectedModelId, null);
  });
});

test("ollama is omitted from the configured catalog when no Ollama key is set (no key borrowing)", () => {
  withoutDedicatedModelEnv(() => {
    // Every OTHER vendor key funded but NO ollama key: nothing configurable
    // should appear — the ollama lane must never borrow another vendor's key.
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.PROSET_OPENAI_API_KEY = "test-proset-openai-key";
    process.env.AI_DEEPSEEK_API_KEY = "test-deepseek-key";
    process.env.GROQ_API_KEY = "test-groq-key";

    const catalog = getConfiguredConversionModelCatalog();
    const configured = [...catalog.regular, ...catalog.advanced, ...Object.values(catalog.classes).flat()];
    assert.ok(
      configured.every((r) => r.provider !== "ollama"),
      "ollama options must not appear without their own key",
    );
  });
});

test("retired catalog ids reset to null (stored preferences fall back to the class default)", () => {
  // The retired provider-lane ids follow the closed-model-trim pattern: they
  // are removed from the union and resolve to null so the resolver resets the
  // stored choice to the class default instead of serving a dormant lane.
  assert.equal(resolveConversionModelId("qwen_35_14b"), null);
  assert.equal(resolveConversionModelId("deepseek_v4_flash"), null);
  assert.equal(resolveConversionModelId("deepseek_flash"), null);
  assert.equal(resolveConversionModelId("deepseek_flash_fireworks"), null);
  assert.equal(resolveConversionModelId("groq_qwen_36_27b"), null);
  assert.equal(resolveConversionModelId("groq_gpt_oss_120b"), null);
  // Retired per Barry (2026-11-26 evening): no GPT open-weight model.
  assert.equal(resolveConversionModelId("gpt_oss_20b"), null);
  assert.equal(resolveConversionModelId("gpt_oss_120b"), null);
  assert.equal(resolveConversionModelId("deepseek_advanced"), null);
  assert.equal(resolveConversionModelId("deepseek_v4_flash_fireworks"), null);
  // The 2026-09 rename alias now collides with a REAL ollama id: deepseek_v4_pro
  // is the current Ollama Cloud DeepSeek V4 Pro lane, not the old deepseek lane.
  assert.equal(resolveConversionModelId("deepseek_v4_pro"), "deepseek_v4_pro");
  // Current ids resolve verbatim (and tolerate surrounding whitespace).
  assert.equal(resolveConversionModelId("gemma4"), "gemma4");
  assert.equal(resolveConversionModelId("  glm_5_3  "), "glm_5_3");
  assert.equal(resolveConversionModelId("not_a_real_model"), null);
  assert.equal(resolveConversionModelId(undefined), null);
  assert.equal(resolveConversionModelId(""), null);
});

// --- Five-class routing (plan Task 1.6) ---

test("conversion types map to five classes", () => {
  assert.equal(getConversionModelClass("summary"), "simple");
  assert.equal(getConversionModelClass("todo_list"), "simple");
  assert.equal(getConversionModelClass("project_plan"), "intermediate");
  assert.equal(getConversionModelClass("spreadsheet"), "advanced");
  assert.equal(getConversionModelClass("academic_research"), "academic");
  assert.equal(getConversionModelClass("bibliography"), "academic");
  assert.equal(getConversionModelClass("course_syllabus"), "academic");
  assert.equal(getConversionModelClass("saints_devotional_prayer"), "saint");
  assert.equal(getConversionModelClass("totally_unknown_type"), "intermediate");
});

test("selected model is primary and the other four act as backups in catalog order", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("project_plan", {
      intermediateModelId: "mimo_v2_6_flash",
    });
    assert.equal(chain.routes.length, 6); // 5 class routes + terminal fallback
    assert.equal(chain.routes[0].selectedModelId, "mimo_v2_6_flash");
    assert.equal(chain.routes[0].reason, "user_selected_model");
    assert.deepEqual(
      chain.routes.slice(0, 5).map((r) => r.selectedModelId),
      ["mimo_v2_6_flash", "mimo_v2_6_pro", "gemma4", "minimax_m3_1_flash", "nemotron_3_super"],
    );
    assert.equal(chain.routes[1].reason, "user_selected_backup");
    assert.equal(chain.routes[4].reason, "user_selected_backup");
    assert.equal(chain.routes[5].selectedModelId, null); // terminal fallback
    assert.equal(chain.routes[5].provider, "ollama");
  });
});

test("no user preference follows the surveyed class lead in catalog order (academic)", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("academic_research", null);
    assert.equal(chain.routes.length, 6); // 5 class routes + terminal fallback
    assert.equal(chain.routes[0].selectedModelId, "kimi_k3"); // surveyed academic lead
    assert.deepEqual(
      chain.routes.slice(0, 5).map((r) => r.selectedModelId),
      ["kimi_k3", "kimi_k3_1_pro", "deepseek_v4_pro", "glm_5_3", "muse_spark_open"],
    );
  });
});

test("a stored pick outside its class catalog is ignored (drops to the class lead)", () => {
  withoutDedicatedModelEnv(() => {
    // glm_5_3 is a selectable id but lives in the advanced/academic/saint
    // catalogs, not intermediate — the intermediate pick falls back to the lead.
    const chain = resolveConversionModelRouteChain("project_plan", {
      intermediateModelId: "glm_5_3",
    });
    assert.equal(chain.routes[0].selectedModelId, "mimo_v2_6_pro");
    assert.equal(chain.routes[0].reason, "configured_bucket_default");
  });
});

test("legacy preferences still resolve: regularModelId maps to intermediate", () => {
  withoutDedicatedModelEnv(() => {
    const chain = resolveConversionModelRouteChain("project_plan", {
      regularModelId: "gemma4",
    } as UserConversionModelPreferences);
    assert.equal(chain.routes[0].selectedModelId, "gemma4");
    assert.equal(chain.routes[0].reason, "user_selected_model");
  });
});

test("stored legacy preferences migrate to the five-class schema", () => {
  const migrated = migrateModelPreferences({
    regularModelId: "gemma4",
    advancedModelId: "kimi_k3",
  });
  assert.equal(migrated.intermediateModelId, "gemma4");
  assert.equal(migrated.advancedModelId, "kimi_k3");
  assert.equal(migrated.simpleModelId, null);
  assert.equal(migrated.academicModelId, null);
  assert.equal(migrated.saintModelId, null);
});

test("v2 preferences pass through migration untouched", () => {
  const migrated = migrateModelPreferences({
    simpleModelId: "gemma4",
    intermediateModelId: "minimax_m3_1_flash",
    advancedModelId: "deepseek_v4_pro",
    academicModelId: "kimi_k3",
    saintModelId: null,
  });
  assert.deepEqual(migrated, {
    simpleModelId: "gemma4",
    intermediateModelId: "minimax_m3_1_flash",
    advancedModelId: "deepseek_v4_pro",
    academicModelId: "kimi_k3",
    saintModelId: null,
    regularModelId: null,
  });
});

test("migrateModelPreferences tolerates null/undefined and resets to the empty schema", () => {
  assert.deepEqual(migrateModelPreferences(null), {
    simpleModelId: null,
    intermediateModelId: null,
    advancedModelId: null,
    academicModelId: null,
    saintModelId: null,
    regularModelId: null,
  });
  assert.deepEqual(migrateModelPreferences(undefined), migrateModelPreferences(null));
});
