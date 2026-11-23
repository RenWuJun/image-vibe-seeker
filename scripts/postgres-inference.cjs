// Opt-in real PostgreSQL/CUDA validation. Supply an isolated profile and connection JSON.
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
// Electron's Node mode can load the actual packaged modules from app.asar.
const appRoot =
  process.env.IVS_VALIDATION_APP_ASAR || path.resolve(__dirname, "..");
const { BackendManager } = require(
  path.join(appRoot, "src/backend-manager.cjs"),
);
const { Features } = require(path.join(appRoot, "src/features.cjs"));
const sharp = require("sharp");
(async () => {
  assert.equal(process.platform, "linux");
  const root = path.resolve(process.argv[2] || "");
  assert.ok(
    process.argv[2] && root.includes("ivs-postgres-"),
    "Supply an isolated ivs-postgres- profile directory.",
  );
  const running = execFileSync(
    "nvidia-smi",
    ["--query-compute-apps=pid,process_name", "--format=csv,noheader"],
    { encoding: "utf8" },
  ).trim();
  assert.equal(running, "", "Do not compete with an existing GPU workload.");
  const connectionFile = path.resolve(process.argv[3]);
  const connection = JSON.parse(await fs.readFile(connectionFile, "utf8"));
  let phase = "";
  const manager = new BackendManager(root, (state) => {
    if (state.job?.phase !== phase) {
      phase = state.job?.phase;
      console.log(new Date().toISOString(), phase, state.job?.message);
    }
  });
  await manager.init();
  const features = new Features(manager);
  await features.init();
  manager.configureLibrary = (input) => features.configureSetup(input);
  if (process.argv.includes("--verify-restart")) {
    await features.switch(features.profile.id, connection.password);
    let summary;
    const run = manager.run.bind(manager);
    manager.run = (command, args, options = {}) =>
      run(command, args, {
        ...options,
        onEvent: (event) => {
          if (event.phase === "embedding" && event.finished) summary = event;
          options.onEvent?.(event);
        },
      });
    manager.syncNow(features.profile.id);
    await manager.task;
    assert.equal(
      manager.job.phase,
      "complete",
      manager.job.message + "\n" + manager.job.logs,
    );
    assert.equal(summary?.embedded, 0);
    assert.equal(summary?.skipped, 3);
    assert.equal(summary?.failed, 0);
    await fs.writeFile(
      path.join(root, "restart-validation.json"),
      JSON.stringify(
        {
          passed: true,
          embedded: summary.embedded,
          skipped: summary.skipped,
          failed: summary.failed,
        },
        null,
        2,
      ),
    );
    console.log("PASS: fresh process skips all three unchanged images.");
    return;
  }
  const folder = path.join(root, "fixtures");
  await fs.mkdir(folder, { recursive: true });
  for (const [name, color] of [
    ["red", "#ff0000"],
    ["blue", "#0000ff"],
    ["green", "#00ff00"],
  ])
    await sharp({
      create: { width: 128, height: 96, channels: 3, background: color },
    })
      .png()
      .toFile(path.join(folder, name + ".png"));
  await manager.allowFolder(folder);
  const started = Date.now();
  await manager.setup({
    folder,
    modelId: "mobileclip2-s0",
    vendor: "nvidia",
    autoEmbed: true,
    calculateAfterEmbed: true,
    batchSize: 2,
    database: {
      mode: "postgres",
      ...connection,
      database: "ivs_pg_demo_20261120",
      createDatabase: !features.profile,
      createNewDatabase: !features.profile,
    },
  });
  await manager.task;
  await fs.writeFile(
    path.join(root, "setup-task.json"),
    JSON.stringify(manager.job, null, 2),
  );
  assert.equal(
    manager.job.phase,
    "complete",
    manager.job.message + "\n" + manager.job.logs,
  );
  assert.equal((await features.stats()).embedded, 3);
  const model = features.profile.modelId;
  async function query(backend, text, image) {
    let vector;
    await manager.run(
      manager.pythonPath(backend),
      [
        ...(await manager.workerArgs("query", backend, model)),
        ...(image ? ["--image", image] : ["--text", text]),
      ],
      {
        onEvent: (event) => {
          if (event.vector) vector = event.vector;
        },
      },
    );
    assert.equal(vector?.length, 512);
    assert.ok(vector.every(Number.isFinite));
    return vector;
  }
  const gpuVector = await query(
    "pytorch-cuda",
    null,
    path.join(folder, "red.png"),
  );
  const ranked = await features.similar({ vector: gpuVector, limit: 3 });
  assert.equal(ranked.items[0].file_name, "red.png");
  assert.ok(ranked.items[0].similarity > 0.999);
  const textVector = await query("pytorch-cuda", "a solid red image");
  assert.equal(
    (await features.similar({ vector: textVector, limit: 3 })).items.length,
    3,
  );
  let passes = 0;
  const recompute = features.recompute.bind(features);
  features.recompute = async (...args) => {
    passes++;
    return recompute(...args);
  };
  manager.syncNow(features.profile.id);
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.equal(passes, 0, "Unchanged sync should not recalculate.");
  const restartLog = execFileSync(
    process.execPath,
    [__filename, root, connectionFile, "--verify-restart"],
    { encoding: "utf8", timeout: 180000 },
  );
  await fs.writeFile(path.join(root, "restart-validation.log"), restartLog);
  const restart = JSON.parse(
    await fs.readFile(path.join(root, "restart-validation.json"), "utf8"),
  );
  manager.install("pytorch-cpu");
  await manager.task;
  await fs.writeFile(
    path.join(root, "cpu-install-task.json"),
    JSON.stringify(manager.job, null, 2),
  );
  assert.equal(
    manager.job.phase,
    "complete",
    manager.job.message + "\n" + manager.job.logs,
  );
  const cpuVector = await query(
    "pytorch-cpu",
    null,
    path.join(folder, "red.png"),
  );
  const maxAbs = Math.max(
    ...cpuVector.map((v, i) => Math.abs(v - gpuVector[i])),
  );
  const dot = cpuVector.reduce((sum, v, i) => sum + v * gpuVector[i], 0);
  assert.ok(
    dot > 0.999,
    "CPU/CUDA image vectors should agree for this fixture.",
  );
  const runtime = {};
  for (const backend of ["pytorch-cuda", "pytorch-cpu"]) {
    runtime[backend] = JSON.parse(
      execFileSync(
        manager.pythonPath(backend),
        [
          "-c",
          "import json,torch; print(json.dumps(dict(torch=torch.__version__,cuda=torch.version.cuda,available=torch.cuda.is_available(),arches=torch.cuda.get_arch_list())))",
        ],
        { encoding: "utf8" },
      ),
    );
    await fs.writeFile(
      path.join(root, backend + "-freeze.txt"),
      execFileSync(manager.pythonPath(backend), ["-m", "pip", "freeze"]),
    );
  }
  await features.task("index");
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  const metadata = await features.withDB((db) => db.libraryMetadata());
  assert.equal(metadata.folder, ".");
  assert.equal((await features.withDB((db) => db.pathStatus())).valid, true);
  await fs.writeFile(
    path.join(root, "shared-query.json"),
    JSON.stringify(
      {
        imageVector: gpuVector,
        textVector,
        modelId: model,
        metadata,
        database: features.profile.database,
      },
      null,
      2,
    ),
  );
  const result = {
    passed: true,
    appRoot,
    seconds: (Date.now() - started) / 1000,
    hardware: manager.hardware,
    runtime,
    images: 3,
    dimension: 512,
    restart,
    cpuCudaDot: dot,
    cpuCudaMaxAbs: maxAbs,
    unchangedSyncRecalculations: passes,
    weightIdentity: await features.requireWeightIdentity(),
    limitations: [
      "Small synthetic fixture only",
      "No Windows or AMD GPU validation",
    ],
  };
  await fs.writeFile(
    path.join(root, "validation.json"),
    JSON.stringify(result, null, 2),
  );
  console.log("PASS", JSON.stringify(result));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
