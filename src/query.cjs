// Shared query contracts for browsing, similarity and recursive cleanup.
const rankings = {
  shortest_nearest: [
    ["min_distance", false],
    ["density", true],
  ],
  longest_nearest: [
    ["min_distance", true],
    ["density", false],
  ],
  highest_density: [
    ["density", true],
    ["min_distance", false],
  ],
  lowest_density: [
    ["density", false],
    ["min_distance", false],
  ],
  most_predictable: [
    ["avg_dist2scored", false],
    ["min_distance", false],
  ],
  most_unpredictable: [
    ["avg_dist2scored", true],
    ["min_distance", false],
  ],
};
function normalize(input = {}) {
  const f = { ...input };
  if (f.workflow === "path-finder") {
    delete f.query;
    f.hideUnscored = !f.unscored;
    if (f.unscored) {
      delete f.scoreMin;
      delete f.scoreMax;
    } else if (
      f.scoreMin !== "" &&
      f.scoreMax !== "" &&
      f.scoreMin != null &&
      f.scoreMax != null &&
      Number(f.scoreMin) > Number(f.scoreMax)
    )
      [f.scoreMin, f.scoreMax] = [f.scoreMax, f.scoreMin];
  }
  for (const key of [
    "scoreMin",
    "scoreMax",
    "distanceMin",
    "distanceMax",
    "predictedMin",
    "predictedMax",
    "confidenceMin",
    "confidenceMax",
    "similarityMin",
    "similarityMax",
  ])
    if (f[key] != null && f[key] !== "" && !Number.isFinite(Number(f[key])))
      throw new Error(`Invalid numeric filter: ${key}`);
  if (f.ranking && !rankings[f.ranking]) throw new Error("Unknown ranking.");
  if (f.before) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.before);
    if (!match) throw new Error("Enter a valid sidecar date (YYYY-MM-DD).");
    const [, y, m, d] = match.map(Number),
      date = new Date(y, m - 1, d);
    if (
      date.getFullYear() !== y ||
      date.getMonth() !== m - 1 ||
      date.getDate() !== d
    )
      throw new Error("Enter a valid sidecar date.");
    f.beforeTimestamp = new Date(y, m - 1, d + 1).getTime() / 1000;
  }
  return f;
}
function where(input = {}) {
  const f = normalize(input),
    parts = [],
    values = [];
  const add = (sql, ...params) => {
    parts.push(sql);
    values.push(...params);
  };
  if (f.ids) {
    if (!f.ids.length) add("1=0");
    else add(`id IN (${f.ids.map(() => "?").join(",")})`, ...f.ids.map(Number));
  }
  if (f.query) {
    const columns =
      f.searchScope === "path"
        ? ["file_path"]
        : f.searchScope === "filename"
          ? ["file_name", "file_path"]
          : ["file_name", "file_path", "tags"];
    const term =
      "%" +
      String(f.query)
        .toLowerCase()
        .replace(/[\\%_]/g, "\\$&") +
      "%";
    add(
      "(" +
        columns
          .map((c) => `LOWER(COALESCE(${c},'')) LIKE ? ESCAPE '\\'`)
          .join(" OR ") +
        ")",
      ...columns.map(() => term),
    );
  }
  if (f.ranking || f.measured)
    add("embedding IS NOT NULL AND min_distance IS NOT NULL");
  if (f.unscored) add("score IS NULL");
  else if (f.hideUnscored) add("score IS NOT NULL");
  if (f.hideUnpredicted) add("predicted_score IS NOT NULL");
  for (const [column, min, max, nullable] of [
    ["score", "scoreMin", "scoreMax", true],
    ["min_distance", "distanceMin", "distanceMax", false],
    ["predicted_score", "predictedMin", "predictedMax", true],
    ["avg_dist2scored", "confidenceMin", "confidenceMax", true],
  ]) {
    for (const [key, op] of [
      [min, ">="],
      [max, "<="],
    ])
      if (f[key] != null && f[key] !== "")
        add(
          nullable
            ? `(${column} IS NULL OR ${column} ${op} ?)`
            : `${column} ${op} ?`,
          Number(f[key]),
        );
  }
  if (f.before)
    add("sidecar_mtime IS NOT NULL AND sidecar_mtime < ?", f.beforeTimestamp);
  return { sql: parts.length ? parts.join(" AND ") : "1=1", values, f };
}
function order(input = {}) {
  const f = normalize(input),
    keys = rankings[f.ranking] || [
      [
        [
          "id",
          "file_name",
          "min_distance",
          "density",
          "score",
          "predicted_score",
          "avg_dist2scored",
        ].includes(f.sort)
          ? f.sort
          : "file_name",
        !!f.desc,
      ],
    ];
  return keys
    .map(([key, desc]) => {
      // Density modes retain original NULL ordering; prediction distances put unknowns last.
      let nulls = "LAST";
      if (f.ranking && key === "density") nulls = desc ? "LAST" : "FIRST";
      return `${key} ${desc ? "DESC" : "ASC"} NULLS ${nulls}`;
    })
    .concat("id ASC")
    .join(",");
}
module.exports = { normalize, where, order, rankings };
